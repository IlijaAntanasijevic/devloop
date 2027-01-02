// Mechanics of /devloop:init and /devloop:new-skill: the skill asks the owner, this module writes.
//   status(plugin, project, { ci })           every file init copies: new, same or differs
//   copy(plugin, project, { ci, replace })    copies new files, replaces only the listed ones, ignores the debate folder in git
//   mergeConfig(project, patch)               checks the patch against DEFAULTS and merges it into .claude/devloop.json
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONFIG_FILE, DEFAULTS, loadConfig, merge } from '../checks/config.mjs';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Copied into the project, so git hooks and CI run without the plugin. Hooks must be executable or git skips them.
const SOURCES = [
  { from: 'checks', to: () => 'tools/checks' },
  { from: 'githooks', to: (cfg) => cfg.git.hooksPath, mode: 0o755 },
];
const CI = { from: 'ci', to: () => '.github/workflows' };

function targets(plugin, cfg, ci) {
  return [...SOURCES, ...(ci ? [CI] : [])].flatMap(({ from, to, mode }) =>
    readdirSync(join(plugin, from)).sort().map((name) => ({ from: join(plugin, from, name), path: join(to(cfg), name), mode })));
}

function stateOf(project, t) {
  const dest = join(project, t.path);
  if (!existsSync(dest)) return 'new';
  return readFileSync(dest).equals(readFileSync(t.from)) ? 'same' : 'differs';
}

export function status(plugin, project, { ci = false } = {}) {
  return targets(plugin, loadConfig(project), ci).map((t) => ({ path: t.path, from: t.from, state: stateOf(project, t) }));
}

export function copy(plugin, project, { ci = false, replace = [] } = {}) {
  const cfg = loadConfig(project);
  const files = targets(plugin, cfg, ci).map((t) => ({ ...t, state: stateOf(project, t) }));
  const unknown = replace.filter((p) => !files.some((f) => f.path === p && f.state === 'differs'));
  if (unknown.length) throw new Error(`--replace takes only files that differ: ${unknown.join(', ')}`);
  const written = [];
  const kept = [];
  for (const f of files) {
    const dest = join(project, f.path);
    if (f.state === 'differs' && !replace.includes(f.path)) {
      kept.push(f.path);
      continue;
    }
    if (f.state !== 'same') {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, readFileSync(f.from));
      written.push(f.path);
    }
    if (f.mode) chmodSync(dest, f.mode);
  }
  if (ignoreDebate(project, cfg.debate.dir)) written.push('.gitignore');
  return { written, kept };
}

// The debate state and report stay local; the report is pasted into the PR.
export function ignoreDebate(project, dir) {
  const bare = (s) => s.trim().replace(/^\/|\/$/g, '');
  const file = join(project, '.gitignore');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (text.split('\n').some((line) => bare(line) === bare(dir))) return false;
  writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${bare(dir)}/\n`);
  return true;
}

const compile = (re, at) => {
  try {
    new RegExp(re);
  } catch (e) {
    throw new Error(`${at}: the regex does not compile (${e.message})`);
  }
};

function checkByPath(list, at) {
  if (!Array.isArray(list)) throw new Error(`${at}: expected an array`);
  list.forEach((e, i) => {
    const ok = isObject(e) && Object.keys(e).every((k) => k === 'pattern' || k === 'skills') && typeof e.pattern === 'string'
      && Array.isArray(e.skills) && e.skills.length > 0 && e.skills.every((s) => typeof s === 'string');
    if (!ok) throw new Error(`${at}[${i}]: expected { "pattern": "<regex>", "skills": ["<skill>", ...] }`);
    compile(e.pattern, `${at}[${i}].pattern`);
  });
}

// Only keys and types the defaults know: the reader would silently ignore a typo, and a broken regex would fail every later check.
export function validate(patch, base = DEFAULTS, path = '') {
  if (!isObject(patch)) throw new Error(`${path || 'config'}: expected an object`);
  for (const [k, v] of Object.entries(patch)) {
    const at = path ? `${path}.${k}` : k;
    // A project can add topics of its own.
    const topic = path === 'review.topics';
    if (!topic && !Object.hasOwn(base, k)) throw new Error(`${at}: unknown key`);
    const def = topic ? '' : base[k];
    if (at === 'skills.byPath') checkByPath(v, at);
    else if (isObject(def)) validate(v, def, at);
    else if (Array.isArray(def)) {
      if (!Array.isArray(v) || !v.every((s) => typeof s === 'string')) throw new Error(`${at}: expected an array of strings`);
    } else if (typeof v !== typeof def) throw new Error(`${at}: expected a ${typeof def}`);
    if (at === 'git.branch' || topic) compile(v, at);
    if (at === 'questions.later' && !['', 'recommendation', 'leave-out'].includes(v)) throw new Error(`${at}: expected "", "recommendation" or "leave-out"`);
  }
}

// The file keeps only what the project set, so a newer plugin brings its new defaults.
export function mergeConfig(project, patch) {
  validate(patch);
  const file = join(project, CONFIG_FILE);
  let own = {};
  if (existsSync(file)) {
    try {
      own = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      throw new Error(`${CONFIG_FILE} is not valid JSON: ${e.message}`);
    }
  }
  const next = merge(own, patch);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
