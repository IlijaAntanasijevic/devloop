// The only reader of .claude/devloop.json. Init copies it into projects next to the checks, so git hooks and CI work without the plugin.
// Process values have defaults; project values (docs, verify, skills by path) have none and come from /devloop:init.
//   node config.mjs <key.path>   prints one value, e.g. `mainBranch` for the git hooks
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Older Node leaves import.meta.main undefined, so every check and guard that uses this file would do nothing and pass.
// Exit 2 is the code that also blocks in a Claude hook.
if (import.meta.main === undefined) {
  console.error(`devloop needs Node 24.2 or newer; this is ${process.version}.`);
  process.exit(2);
}

export const CONFIG_FILE = '.claude/devloop.json';

export const DEFAULTS = {
  mainBranch: 'main',
  // A first version: shorter debates by default, and planning proposes what can wait.
  mvp: false,
  verify: '',
  check: '',
  docs: { rules: [], protections: '', adr: '', locked: [], roadmap: 'ROADMAP.md' },
  // Model and effort are for all planning, in every profile. `similar`: a new project also looks up similar products on the internet.
  plan: { sections: ['Rules', 'Acceptance criteria', 'Paths'], paths: 'Paths', model: 'opus', effort: 'high', similar: false },
  // Asked at the first branch plan.
  language: { documents: '', questions: '' },
  // What `later` does with a question that does not block: '' asks every time, 'recommendation' or 'leave-out'.
  questions: { later: '' },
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
    // An estimate at API prices, which nobody pays on a subscription; without it there is no question every `budgetStepUsd` either.
    showCost: false,
    profile: 'balanced',
    // `command` is for /code-review and /security-review.
    profiles: {
      economy: {
        implementer: { model: 'sonnet', effort: 'medium' },
        critic: { model: 'sonnet', effort: 'high' },
        'reviewer-security': { model: 'opus', effort: 'high' },
        'reviewer-arch': { model: 'sonnet', effort: 'medium' },
        judge: { model: 'sonnet', effort: 'high' },
        command: { model: 'sonnet', effort: 'high' },
      },
      balanced: {
        implementer: { model: 'sonnet', effort: 'high' },
        critic: { model: 'opus', effort: 'high' },
        'reviewer-security': { model: 'opus', effort: 'xhigh' },
        'reviewer-arch': { model: 'opus', effort: 'high' },
        judge: { model: 'opus', effort: 'high' },
        command: { model: 'opus', effort: 'high' },
      },
      max: {
        implementer: { model: 'opus', effort: 'xhigh' },
        critic: { model: 'opus', effort: 'xhigh' },
        'reviewer-security': { model: 'opus', effort: 'xhigh' },
        'reviewer-arch': { model: 'opus', effort: 'xhigh' },
        judge: { model: 'opus', effort: 'high' },
        command: { model: 'opus', effort: 'xhigh' },
      },
    },
    keepAwake: true,
    dir: '.debate',
    // Generated files left out of the diff the agents get.
    diffExclude: ['**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/packages.lock.json', '**/Migrations/*.Designer.cs', '**/*ModelSnapshot.cs', '**/routeTree.gen.ts'],
  },
  // When a person should look at the code. `lines` of code since the last look, without tests and documents; `rejected` findings in one branch.
  // `topics`: regexes for paths, without regard to case. No bare `session`: many products have sessions of another kind. The first change of each is announced once; an empty one turns it off.
  review: {
    lines: 3000,
    rejected: 5,
    topics: {
      'sign-in': 'auth(?!or)|log-?in|sign-?(in|up|out)|password|permission|(^|[/_.-])roles?([/_.-]|$)|(access|refresh|reset)[-_]?token|jwt|2fa|mfa',
      payments: 'payment|billing|invoice|checkout|refund|payout|subscription|stripe|paypal',
      'the data model': 'migrations?/|\\.sql$|(^|/)schema\\.|\\.prisma$|(^|/)(entities|models?)/|dbcontext',
      'the public API': 'openapi|swagger|controllers?/|endpoints?/|(^|[/.])api/|routers?/|\\.graphql$|\\.proto$',
      deployment: '(^|/)(dockerfile|caddyfile|procfile)|(^|/)compose[^/]*\\.ya?ml$|(^|/)deploy(ment)?/|\\.github/workflows/|k8s/|helm/|terraform|\\.tf$|nginx',
    },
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
