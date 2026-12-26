// The only reader of .claude/devloop.json. Init copies it into projects next to the checks, so git hooks and CI work without the plugin.
// Process values have defaults; project values (docs, verify, skills by path) have none and come from /devloop:init.
//   node config.mjs <key.path>   prints one value, e.g. `mainBranch` for the git hooks
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CONFIG_FILE = '.claude/devloop.json';

export const DEFAULTS = {
  mainBranch: 'main',
  verify: '',
  docs: { rules: [], protections: '', adr: '', locked: [] },
  plan: { sections: ['Rules', 'Acceptance criteria', 'Paths'], paths: 'Paths' },
  skills: {
    base: {
      implementer: ['devloop:code-quality'],
      critic: ['devloop:security-privacy', 'devloop:code-quality'],
      'reviewer-security': ['devloop:security-privacy'],
      'reviewer-arch': ['devloop:quality-ops', 'devloop:code-quality'],
      judge: [],
    },
    byPath: [],
  },
  debate: {
    maxRounds: 3,
    budgetStepUsd: 30,
    model: 'opus',
    effort: { implementer: 'xhigh', critic: 'xhigh', 'reviewer-security': 'xhigh', 'reviewer-arch': 'xhigh', judge: 'high', command: 'xhigh' },
    dir: '.debate',
    // Generated files left out of the diff the agents get.
    diffExclude: ['**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/packages.lock.json', '**/Migrations/*.Designer.cs', '**/*ModelSnapshot.cs', '**/routeTree.gen.ts'],
  },
  git: {
    commitTypes: ['feat', 'fix', 'chore', 'docs', 'refactor', 'test', 'perf', 'build', 'ci', 'revert'],
    branch: '^((feat|fix|chore)/[a-z0-9]+(-[a-z0-9]+)+|dependabot/.+)$',
    hooksPath: '.githooks',
  },
  pentest: { hosts: ['localhost', '127.0.0.1', '[::1]'], suffixes: ['.localhost'], reports: 'docs/pentest', effort: 'xhigh' },
  migrations: { label: 'migration:contract' },
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Objects merge key by key; arrays and plain values from the project replace the default.
export function merge(base, own) {
  if (!isObject(base) || !isObject(own)) return own === undefined ? base : own;
  const out = { ...base };
  for (const [k, v] of Object.entries(own)) out[k] = merge(base[k], v);
  return out;
}

export function projectRoot() {
  return process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
}

// A missing file means defaults; a broken one throws, so a guard never runs on half-read rules.
export function loadConfig(root = projectRoot()) {
  let text;
  try {
    text = readFileSync(join(root, CONFIG_FILE), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return DEFAULTS;
    throw e;
  }
  try {
    return merge(DEFAULTS, JSON.parse(text));
  } catch (e) {
    throw new Error(`${CONFIG_FILE} is not valid JSON: ${e.message}`);
  }
}

if (import.meta.main) {
  if (!process.argv[2]) {
    console.error('usage: config.mjs <key.path>');
    process.exit(1);
  }
  const value = process.argv[2].split('.').reduce((v, k) => v?.[k], loadConfig());
  console.log(typeof value === 'string' ? value : JSON.stringify(value));
}
