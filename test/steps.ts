// For the tests of the steps after the documents and of a change of the idea: an owner who answers by what is asked, and agents for a whole project.
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { vi } from 'vitest';
import { agent, agents, none, o, owner, project } from './planning.ts';
import type { FullUi } from '../debate/project.ts';
import type { Reply } from '../debate/types.ts';
import { startProject } from '../plan/start.ts';

for (const who of ['AUTHOR', 'COMMITTER']) {
  vi.stubEnv(`GIT_${who}_NAME`, 'Test');
  vi.stubEnv(`GIT_${who}_EMAIL`, 'test@example.com');
}
vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
// Whole projects with many git calls; slow when the computer is busy.
vi.setConfig({ testTimeout: 30_000 });

export type Ask = [RegExp, ...string[]];
export type Who = { asks?: Ask[]; replies?: Reply[]; confirms?: (true | string | null)[]; texts?: string[]; picks?: (number[] | null)[] };
// Answers by what is asked, so a test names only the questions it is about; an unknown question fails.
export function full({ asks = [], texts = [], picks = [], ...rest }: Who = {}) {
  const { ui, seen } = owner(rest);
  const lists: string[][] = [];
  const all: FullUi = {
    ...ui,
    async ask(question) {
      seen.asks.push(question);
      const known = asks.find(([re]) => re.test(question));
      if (!known || known.length < 2) throw new Error(`unscripted ask: ${question}`);
      return known.length > 2 ? (known.splice(1, 1)[0] as string) : (known[1] as string);
    },
    write: async () => texts.shift() ?? null,
    async pick(title, _text, items) {
      lists.push([title, ...items.map((x) => x.label)]);
      if (!picks.length) throw new Error(`unscripted list: ${title}`);
      return picks.shift()!;
    },
  };
  return { ui: all, seen, lists };
}

export const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'steps-')));
export const doc = (x: { files?: Record<string, string>; [k: string]: unknown } = {}) => ({ changes: [], records: [], needs: [], questions: [], ...x, files: Object.entries(x.files ?? {}).map(([path, text]) => ({ path, text })) });
export const ROADMAP = '# Roadmap\n\n## Phase 1: base\n\n| Branch | What |\n|---|---|\n| `chore/project-skeleton` | Build, lint, one test |\n| `feat/booking-list` | List |\n';
export const FORM = '^((feat|fix|chore)/[a-z0-9]+(-[a-z0-9]+)+|dependabot/.+)$';
export const TYPES = ['feat', 'fix', 'chore', 'docs', 'refactor', 'test', 'perf', 'build', 'ci', 'revert'];
export const SETUP = { mainBranch: 'main', check: 'npm run check', commitTypes: TYPES, branch: FORM, script: '', reasons: 'check is from the architecture.', ...none };
export const skillText = (name: string, rule = 'NEVER skip the index: lists get slow.') => `---\nname: ${name}\ndescription: "Rules for the server"\n---\n\n# ${name}\n\n- ${rule}\n`;
export const T = { setup: 'planner: the setup', list: 'planner: which skills', texts: 'planner: the texts of the skills', start: 'planner: the start files', affected: 'planner: what a change touches', edits: 'planner: the edits of a change', critic: 'docs-critic: read the documents', update: 'planner: the skills and the real code', correct: 'planner: correct', draft: 'planner: draft' };
export const START = doc({ files: { 'CLAUDE.md': '# Bookings\n\nRules: docs/RULES.md', 'README.md': '# Bookings' } });
export const prompts = (key: string) => agents.calls.filter((c) => c.key === key).map((c) => c.req.prompt);
export const steps = (dir: string, extra: Record<string, unknown> = {}) => {
  const name = `${basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-server`;
  const plan = { name, pattern: '^src/', always: ['reviewer-security'] };
  Object.assign(agents.script, {
    'planner: what you understood': { text: 'A booking app.', ...none },
    'planner: the logic of the product': doc({ files: { 'docs/BUSINESS.md': '# Business\n\n- Guests book rooms.' } }),
    'planner: the rules by area': doc({ files: { 'docs/rules/bookings.md': '# bookings\n\n- One guest per booking.' } }),
    'planner: what to look up': { terms: [], ...none },
    'planner: the architecture': doc({ files: { 'docs/ARCHITECTURE.md': '# Architecture' } }),
    'planner: protections and privacy': doc({ files: { 'docs/SECURITY.md': '# Protections' } }),
    'planner: the roadmap': doc({ files: { 'ROADMAP.md': ROADMAP } }),
    [T.critic]: none,
    [T.setup]: SETUP,
    [T.list]: { skills: [{ ...plan, covers: 'The server' }, { name: name.replace('server', 'screens'), pattern: '^web/', always: [], covers: 'The screens' }], ...none },
    [T.texts]: { skills: [{ ...plan, text: skillText(name) }], ...none },
    [T.start]: START,
    ...extra,
  });
  return name;
};
export const choice = { small: 'mark' as const, similar: false, ...agent };
export const DOCS: Ask[] = [[/not a git repo/, 'y'], [/What do you start from/, 'w'], [/What else/, 'n'], [/first version/, 'n'], [/the design/, 'n']];
export const all = (x: Ask[] = []): Ask[] => [...x, ...DOCS, [/^The next step is/, 'y'], [/on GitHub/, 'y'], [/Turn on the git hooks/, 'y'], [/no commit yet/, 'y'], [/origin\/HEAD/, 'y'], [/Plan the first branch/, 'n'], [/Create the branch/, 'y']];
export const begin = async (dir: string, who: Who = {}, x: typeof choice | null = choice) => {
  const f = full({ replies: ['English', 'English'], texts: ['An app for bookings.'], picks: [[0]], ...who, asks: all(who.asks) });
  return { result: await startProject(await project(dir), x, o, f.ui), ...f };
};
