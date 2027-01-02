// A project from zero in real folders: only the agents and the owner are scripted.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { agent, agents, branch, job, keys, none, o, owner, project, read } from './planning.ts';
import type { FullUi } from '../debate/project.ts';
import type { Question, Reply } from '../debate/types.ts';
import { openQuestions } from '../plan/questions.ts';
import { newPlan } from '../plan/run.ts';
import { answerInDocuments, startProject } from '../plan/start.ts';
import { commit, git, tempRepo, write } from './gitrepo.ts';
import { blocks, waits } from './harness.ts';

// Commits of devloop itself run with the developer's git config; the tests give it a name.
vi.stubEnv('GIT_AUTHOR_NAME', 'Test');
vi.stubEnv('GIT_AUTHOR_EMAIL', 'test@example.com');
vi.stubEnv('GIT_COMMITTER_NAME', 'Test');
vi.stubEnv('GIT_COMMITTER_EMAIL', 'test@example.com');
vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');

type Out = { files?: Record<string, string>; changes?: object[]; records?: object[]; needs?: object[]; questions?: Question[] };
const doc = ({ files = {}, ...rest }: Out = {}) => ({ files: Object.entries(files).map(([path, text]) => ({ path, text })), changes: [], records: [], needs: [], questions: [], ...rest });
const page = { lang: 'en', title: 'Look', css: 'body{}', body: '<h1>Bookings</h1>', script: '' };
const ROADMAP = '# Roadmap\n\n## Phase 1: base\n\n| Branch | What |\n|---|---|\n| `chore/project-skeleton` | Build, lint, one test |\n| `feat/booking-list` | List |';
const T = {
  understood: 'planner: what you understood', business: 'planner: the logic of the product', rules: 'planner: the rules by area', terms: 'planner: what to look up', architecture: 'planner: the architecture',
  design: 'planner: the design', protections: 'planner: protections and privacy', roadmap: 'planner: the roadmap', critic: 'docs-critic: read the documents', corrections: 'planner: corrections', answered: 'planner: Owner answers', change: 'planner: an answer to an open question of the documents', correct: 'planner: correct',
};
const SCRIPT = () => ({
  [T.understood]: { text: 'A booking app.', ...none },
  [T.business]: doc({ files: { 'docs/BUSINESS.md': '# Business\n\n- Guests book rooms.\n- A booking has a number. [proposal]' } }),
  [T.rules]: doc({ files: { 'docs/rules/bookings.md': '# bookings\n\n- One guest per booking.', 'docs/rules/accounts.md': '# accounts\n\n- Sign in by email.' } }),
  [T.terms]: { terms: [], ...none },
  [T.architecture]: doc({ files: { 'docs/ARCHITECTURE.md': '# Architecture\n\nOne server.' }, records: [{ title: 'One database', text: 'SQLite, because it is small.' }, { title: 'The database itself refuses a double booking of the same room', text: 'A constraint.' }] }),
  [T.design]: { ...doc({ files: { 'docs/DESIGN.md': '# Design\n\nBlue.' } }), page },
  [T.protections]: doc({ files: { 'docs/SECURITY.md': '# Protections\n\n| Risk | Protection | Checked by |' } }),
  [T.roadmap]: doc({ files: { 'ROADMAP.md': ROADMAP } }),
  [T.critic]: none,
  'docs-critic: Owner answers': none,
});

// The steps after the documents, and the first plan; skipped unless a test wants them.
const AFTER: [RegExp, keyof Steps][] = [[/^The next step is the setup/, 'setup'], [/^The next step is the project's skills/, 'skills'], [/^The next step is CLAUDE/, 'start'], [/^The documents are ready\. Plan/, 'plan']];
type Steps = { setup?: string; skills?: string; start?: string; plan?: string };
type Who = { steps?: Steps; asks?: string[]; replies?: Reply[]; confirms?: (true | string | null)[]; texts?: (string | null)[]; picks?: (number[] | null)[] };
function full(who: Who = {}) {
  const { ui, seen } = owner(who);
  const { texts = ['An app for bookings.'], picks = [] } = who;
  const lists: string[][] = [];
  const all: FullUi = {
    ...ui,
    async ask(question, choices) {
      const step = AFTER.find(([re]) => re.test(question))?.[1];
      return step ? (who.steps?.[step] ?? 'n') : ui.ask(question, choices);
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

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'zero-')));
const choice = { small: 'mark' as const, similar: false, ...agent };
const LANGUAGES: Reply[] = ['English', 'English'];
// Make the repo, write text, that is all, the static page, no browser, commit.
const ASKS = ['y', 'w', 'n', 'n', 's', 'n', 'y'];
const start = async (dir: string, who: Who = {}, x: typeof choice | null = choice) => {
  const f = full({ asks: [...ASKS], replies: [...LANGUAGES], ...who });
  const result = await startProject(await project(dir), x, o, f.ui);
  return { result, ...f };
};
const begun = (extra: Record<string, unknown> = {}) => Object.assign(agents.script, SCRIPT(), extra);
const prompts = (key: string) => agents.calls.filter((c) => c.key === key).map((c) => c.req.prompt);

describe('from an empty folder to a roadmap', () => {
  it('writes every document after a yes, and commits only them', async () => {
    begun();
    const dir = folder();
    write(dir, 'private-notes.txt', 'mine');
    const { result, seen } = await start(dir);
    expect(result.code).toBe(0);
    expect(keys()).toEqual([T.understood, T.business, T.rules, T.terms, T.architecture, T.design, T.protections, T.roadmap, T.critic]);
    // The mark is in what the owner reads, not in the file.
    expect(seen.texts[1]).toContain('- A booking has a number. [proposal]');
    expect(read(dir, 'docs/BUSINESS.md')).toBe('# Business\n\n- Guests book rooms.\n- A booking has a number.\n');
    expect(read(dir, 'docs/RULES.md')).toContain('- [bookings](rules/bookings.md)\n- [accounts](rules/accounts.md)');
    expect(read(dir, 'docs/adr/001-one-database.md')).toContain('# 001: One database');
    // A long title is cut between two words.
    expect(existsSync(join(dir, 'docs/adr/002-the-database-itself-refuses-a-double-booking-of-the-same.md'))).toBe(true);
    expect(JSON.parse(read(dir, '.claude/devloop.json')).docs).toEqual({ rules: ['docs/BUSINESS.md', 'docs/RULES.md', 'docs/ARCHITECTURE.md', 'docs/DESIGN.md'], adr: 'docs/adr', protections: 'docs/SECURITY.md' });
    const committed = git(dir, 'show', '--name-only', '--format=%s', 'HEAD').stdout.trim().split('\n');
    expect(committed[0]).toBe('docs(project): describe the product and its roadmap');
    expect(committed).toEqual(expect.arrayContaining(['ROADMAP.md', 'docs/design.html', '.claude/devloop.json', '.gitignore']));
    expect(committed.join()).not.toMatch(/private-notes|\.debate/);
    expect(branch(dir)).toBe('main');
    const p = await project(dir);
    expect(p.documents).toBe('done');
    expect(p.roadmap[0].branches).toEqual(['chore/project-skeleton', 'feat/booking-list']);
    expect(result.text).toContain('2 branches in 1 phases, the first one is chore/project-skeleton');
  });

  it('every step is a new session that gets the idea, what was confirmed and the documents so far', async () => {
    begun();
    await start(folder());
    const sessions = [T.business, T.rules, T.roadmap].map((k) => agents.calls.find((c) => c.key === k)!.req);
    expect(new Set(sessions.map((r) => r.sessionId)).size).toBe(3);
    for (const { prompt } of sessions) expect(prompt).toMatch(/The documents of a project[\s\S]*An app for bookings\.[\s\S]*A booking app\./);
    expect(sessions[2].prompt).toContain('- `docs/rules/bookings.md`');
    expect(sessions[2].prompt).toContain('the first branch is always the foundation');
  });

  it('without a yes there is no repo, and nothing is written', async () => {
    begun();
    const dir = folder();
    const { result } = await start(dir, { asks: ['n'] });
    expect(result.text).toContain('Nothing changed');
    expect(existsSync(join(dir, '.git')) || existsSync(join(dir, '.gitignore'))).toBe(false);
  });

  it('a stop while reading keeps the document: going on shows it without a new call', async () => {
    begun();
    const dir = folder();
    const first = await start(dir, { confirms: [true, null] });
    expect(first.result.text).toContain('Continue the project');
    expect(existsSync(join(dir, 'docs/BUSINESS.md'))).toBe(false);
    expect((await project(dir)).documents).toBe('started');
    const again = await start(dir, { asks: ['s', 'n', 'y'], replies: [] }, null);
    expect(again.result.code).toBe(0);
    expect(keys().filter((k) => k === T.business)).toHaveLength(1);
    expect(again.seen.texts[0]).toContain('Guests book rooms.');
  });

  it('the owner changes the text, and a change of an earlier document comes with the current one', async () => {
    const changed = doc({ files: { 'docs/ARCHITECTURE.md': '# Architecture\n\nTwo servers.' }, changes: [{ file: 'docs/BUSINESS.md', old: 'Guests book rooms.', new: 'Guests and staff book rooms.' }] });
    begun({ 'planner: change': changed });
    const dir = folder();
    const { seen } = await start(dir, { confirms: [true, true, true, 'staff book too'] });
    expect(prompts('planner: change')[0]).toContain('staff book too');
    expect(seen.texts[4]).toMatch(/Two servers\.[\s\S]*docs\/BUSINESS\.md: what changes[\s\S]*- - Guests book rooms\.\n\+ - Guests and staff book rooms\./);
    expect(read(dir, 'docs/BUSINESS.md')).toContain('- Guests and staff book rooms.');
  });

  it('the design can be skipped or a clickable prototype; the page can never load or send anything', async () => {
    begun();
    const skipped = folder();
    await start(skipped, { asks: ['y', 'w', 'n', 'n', 'n', 'y'] });
    expect(keys()).not.toContain(T.design);
    expect(existsSync(join(skipped, 'docs/DESIGN.md'))).toBe(false);

    begun({ [T.design]: { ...doc({ files: { 'docs/DESIGN.md': 'd' } }), page: { ...page, script: 'go()' } } });
    const dir = folder();
    await start(dir, { asks: ['y', 'w', 'n', 'n', 'c', 'n', 'y'] });
    const html = read(dir, 'docs/design.html');
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('go()'));
    expect(html).toMatch(/default-src 'none'.*script-src 'unsafe-inline'/);
  });

  it('what cannot be used goes back with the reason: another file, a script in a static page, a roadmap without branches', async () => {
    begun({
      [T.business]: doc({ files: { 'docs/BUSINESS.md': 'b', '.github/workflows/x.yml': 'x' } }),
      [T.design]: { ...doc({ files: { 'docs/DESIGN.md': 'd' } }), page: { ...page, script: 'go()' } },
      [T.roadmap]: doc({ files: { 'ROADMAP.md': 'No branches.' } }),
      [T.correct]: (_: unknown, n: number) => [SCRIPT()[T.business], SCRIPT()[T.design], SCRIPT()[T.roadmap]][n],
    });
    const dir = folder();
    await start(dir);
    expect(prompts(T.correct).map((x) => /cannot use your answer: (.{30})/.exec(x)![1])).toEqual(['".github/workflows/x.yml" cann', 'This page is static, so `page.', 'No branch can be read from ROA']);
    expect(existsSync(join(dir, '.github'))).toBe(false);
  });

  it('small choices as questions: a proposal in the text is sent back', async () => {
    begun({ [T.correct]: doc({ files: { 'docs/BUSINESS.md': 'b' } }) });
    await start(folder(), {}, { ...choice, small: 'ask' as never });
    expect(prompts(T.business)[0]).toContain('every choice as a question of its own');
    expect(prompts(T.correct)[0]).toContain('cannot be marked [proposal]');
  });
});

describe('what the owner starts from', () => {
  it('chosen folders of an old project and files; a file is copied only after a yes', async () => {
    begun();
    const old = folder();
    write(old, 'src/a.ts', 'x'.repeat(4000));
    write(old, 'docs/notes.md', 'n');
    write(old, '.env', 'KEY=1');
    write(old, 'node_modules/x/index.js', 'x');
    const notes = join(folder(), 'my notes.md');
    write(join(notes, '..'), 'my notes.md', 'hello');
    const dir = folder();
    // Dropped on the window: a path with a backslash before the space.
    const { lists } = await start(dir, { asks: ['y', 'f', 'f', 'n', 'f', 'n', 'n', 's', 'n', 'y'], replies: [...LANGUAGES, old, notes.replace(' ', '\\ '), notes], picks: [[1]], texts: [] });
    expect(lists[0]).toEqual([`What to read in ${old}`, 'docs/**', 'src/**']);
    // Only a listed part may be searched, so the agent is told to start there.
    expect(agents.calls[0].req.prompt).toContain('`<folder>/src` for `src/**`');
    // The same file a second time is not asked about.
    const { sources } = agents.calls[0].req;
    expect(sources).toEqual([{ path: old, parts: ['src/**'] }, { path: notes }]);
    expect(existsSync(join(dir, 'docs/input'))).toBe(false);

    agents.calls = [];
    const other = folder();
    await start(other, { asks: ['y', 'f', 'y', 'n', 'n', 's', 'n', 'y'], replies: [...LANGUAGES, notes], texts: [] });
    expect(agents.calls[0].req.sources).toEqual([{ path: 'docs/input/my notes.md' }]);
    expect(git(other, 'show', '--name-only', '--format=', 'HEAD').stdout).toContain('docs/input/my notes.md');
  });

  it('a project with code offers its own folders first and is not told to start with a foundation', async () => {
    begun();
    const dir = tempRepo('code-');
    write(dir, 'src/a.ts', 'export {};');
    commit(dir, 'feat(app): start');
    const { lists, result } = await start(dir, { asks: ['w', 'n', 'n', 's', 'n'], picks: [[2]] });
    expect(lists[0]).toEqual([`What to read in ${dir}`, '*', '.claude/**', 'src/**']);
    expect(agents.calls[0].req.sources).toEqual([{ path: dir, parts: ['src/**'] }]);
    expect(prompts(T.roadmap)[0]).toContain('Its file is `ROADMAP.md`.');
    expect(prompts(T.roadmap)[0]).toContain('the first branch builds on it');
    // A repo with commits is the owner's: devloop does not commit there.
    expect(git(dir, 'log', '--format=%s').stdout.trim()).toBe('feat(app): start');
    expect(result.code).toBe(0);
  });

  it('an existing document is shown as its difference', async () => {
    begun();
    const dir = folder();
    write(dir, 'ROADMAP.md', '# Roadmap\n\nMy old plan.\n');
    const { seen } = await start(dir);
    expect(seen.texts.at(-1)).toMatch(/ROADMAP\.md: what changes[\s\S]*- My old plan\.[\s\S]*\+ ## Phase 1: base/);
  });
});

describe('the internet', () => {
  it('only the confirmed lines go to the researcher, and nothing about the project', async () => {
    begun({
      [T.terms]: { terms: ['PostgreSQL: current version', 'Booking app for the Sunset hotel'], ...none },
      [T.business]: (_: unknown, n: number) => (n === 0 ? doc({ questions: [waits('Who books?')] }) : null),
      [T.answered]: SCRIPT()[T.business],
      'researcher: look up': { facts: [{ term: 'PostgreSQL: current version', text: 'Version 18.', sources: ['https://www.postgresql.org'] }] },
    });
    const { lists } = await start(folder(), { replies: [...LANGUAGES, 'SECRET ANSWER'], picks: [[0]] });
    expect(lists).toEqual([['Look up technologies on the internet?', 'PostgreSQL: current version', 'Booking app for the Sunset hotel']]);
    const { prompt, sources } = agents.calls.find((c) => c.req.agent === 'researcher')!.req;
    expect(prompt).toContain('- PostgreSQL: current version');
    expect(prompt).not.toMatch(/Sunset|An app for bookings|A booking app|SECRET ANSWER/);
    expect(sources).toBeUndefined();
    expect(prompts(T.architecture)[0]).toContain('Version 18.');
  });

  it('a stop at the list does not pay for it twice', async () => {
    begun({ [T.terms]: { terms: ['PostgreSQL: current version'], ...none } });
    const dir = folder();
    const first = await start(dir, { picks: [null] });
    expect(first.result.text).toContain('Continue the project');
    const again = await start(dir, { asks: ['s', 'n', 'y'], replies: [], picks: [[]] }, null);
    expect(again.result.code).toBe(0);
    expect(keys().filter((k) => k === T.terms)).toHaveLength(1);
  });

  it('similar products only when it is on; without a chosen line nothing is looked up', async () => {
    begun({ [T.terms]: { terms: ['room booking software'], ...none } });
    const { lists } = await start(folder(), { picks: [[], []] }, { ...choice, similar: true });
    expect(lists.map((l) => l[0])).toEqual(['Look up similar products on the internet?', 'Look up technologies on the internet?']);
    expect(agents.calls.some((c) => c.req.agent === 'researcher')).toBe(false);
  });
});

describe('docs-critic', () => {
  const fix = doc({ changes: [{ file: 'docs/rules/bookings.md', old: 'One guest per booking.', new: 'Up to four guests per booking.' }] });
  it('its questions correct the documents, and then it reads once more, at most twice', async () => {
    begun({ [T.critic]: { questions: [waits('How many guests?')] }, [T.corrections]: (_: unknown, n: number) => (n ? doc({ changes: [{ file: 'docs/BUSINESS.md', old: '', new: '- Up to four.' }] }) : fix) });
    const dir = folder();
    const { result, seen } = await start(dir, { replies: [...LANGUAGES, 'Four', 'Four, really'] });
    expect(result.code).toBe(0);
    expect(read(dir, 'docs/rules/bookings.md')).toContain('Up to four guests');
    expect(keys().filter((k) => k === T.critic)).toHaveLength(2);
    expect(prompts(T.corrections)[1]).toContain('Four, really');
    // The commit is still ahead, so no step before it says that everything is done.
    expect(seen.logs.filter((l) => /^\[/.test(l)).at(-1)).toMatch(/^\[92%\] Planning: commit · step 13, at least 0 left/);
    expect(seen.logs.join('\n')).not.toMatch(/\[100%\]|at least -/);
  });

  it('an answer that changes nothing ends it', async () => {
    begun({ [T.critic]: { questions: [waits('How many guests?')] }, [T.corrections]: doc() });
    await start(folder(), { replies: [...LANGUAGES, 'As it is'] });
    expect(keys().filter((k) => k === T.critic)).toHaveLength(1);
  });
});

describe('questions the documents leave open', () => {
  const OPEN = '- Open: Q-1, see docs/QUESTIONS.md';
  const asks = (q: Question, needs: string[], text = OPEN) => ({
    [T.business]: doc({ questions: [q] }),
    [T.answered]: doc({ files: { 'docs/BUSINESS.md': `# Business\n\n${text}` } }),
    [T.roadmap]: doc({ files: { 'ROADMAP.md': ROADMAP }, needs: [{ id: 'Q-1', branches: needs }] }),
  });
  const later: Reply[] = [...LANGUAGES, { later: true }];

  it('a blocking one does not stop the documents, only the plan of the branch that needs it', async () => {
    begun(asks(blocks('Who pays?'), ['feat/booking-list']));
    const dir = folder();
    const { result } = await start(dir, { replies: [...later] });
    expect(result.code).toBe(0);
    expect(result.text).toContain('Q-1 Who pays? (needed by feat/booking-list)');
    expect(openQuestions(dir)[0]).toMatchObject({ branch: 'project', blocks: true, now: 'nothing, that part of the documents waits', needs: ['feat/booking-list'] });
    expect(prompts(T.answered)[0]).toContain('put the line `Open: Q-1, see docs/QUESTIONS.md`');
    const p = await project(dir);
    // It is not an unfinished plan of a branch called "project".
    expect(p.unfinished).toEqual([]);
    const held = await newPlan(p, job(p, 'feat/booking-list'), o, owner().ui);
    expect(held).toMatchObject({ code: 1, text: expect.stringContaining('feat/booking-list waits for Q-1 Who pays?') });
  });

  it('one that can wait is in the plan of the branch that rests on it', async () => {
    begun(asks(waits('Limit?'), ['feat/booking-list']));
    const dir = folder();
    await start(dir, { replies: [...later], asks: ['y', 'w', 'n', 'n', 'r', 's', 'n', 'y'] });
    const p = await project(dir);
    await newPlan(p, job(p, 'feat/booking-list'), o, owner({ asks: ['n'] }).ui);
    expect(read(dir, 'docs/plans/feat/booking-list.md')).toContain('- Q-1 Limit? Open, for now: A (by the recommendation) (docs/QUESTIONS.md)');
  });

  it('the roadmap cannot leave it out: no line in a document, or no branch for a blocking one', async () => {
    begun({ ...asks(blocks('Who pays?'), [], 'Nothing about it.'), [T.correct]: (_: unknown, n: number) => (n ? doc({ files: { 'ROADMAP.md': `${ROADMAP}\n\n${OPEN}` }, needs: [{ id: 'Q-1', branches: ['feat/booking-list'] }] }) : doc({ files: { 'ROADMAP.md': `${ROADMAP}\n\n${OPEN}` }, needs: [{ id: 'Q-1', branches: [] }] })) });
    await start(folder(), { replies: [...later] });
    expect(prompts(T.correct)[0]).toContain('no document says so');
    expect(prompts(T.correct)[1]).toContain('must name the branches that wait');
  });

  const CHANGE = { ...doc({ changes: [{ file: 'docs/BUSINESS.md', old: OPEN, new: '- At most five.' }] }), branch: '', content: '' };
  const withOpen = async (extra: Record<string, unknown> = {}) => {
    begun({ ...asks(waits('Limit?'), ['feat/booking-list']), ...extra });
    const dir = folder();
    await start(dir, { replies: [...later], asks: ['y', 'w', 'n', 'n', 'r', 's', 'n', 'y'] });
    return dir;
  };

  it('the answer goes into every document after a yes and closes it', async () => {
    const dir = await withOpen({ [T.change]: CHANGE });
    const f = full({ replies: ['Five'] });
    const result = await answerInDocuments(await project(dir), 'Q-1', o, f.ui);
    expect(result.code).toBe(0);
    expect(f.seen.texts[0]).toMatch(/Your answer: Five[\s\S]*\+ - At most five\./);
    expect(read(dir, 'docs/BUSINESS.md')).toContain('- At most five.');
    expect(openQuestions(dir)).toEqual([]);
  });

  it('a document that still says it is open goes back', async () => {
    const dir = await withOpen({ [T.change]: { ...CHANGE, changes: [] }, [T.correct]: CHANGE });
    await answerInDocuments(await project(dir), 'Q-1', o, full({ replies: ['Five'] }).ui);
    expect(prompts(T.correct)[0]).toContain('docs/BUSINESS.md still says');
    expect(openQuestions(dir)).toEqual([]);
  });

  it('when code already rests on it, the answer becomes a new branch in the roadmap', async () => {
    const dir = await withOpen({ [T.change]: { ...CHANGE, branch: 'fix/booking-limit', content: 'At most five' } });
    write(dir, 'src/a.ts', '// temporary: Q-1, see docs/QUESTIONS.md\nconst max = 1;\n');
    const f = full({ replies: ['Five'] });
    const result = await answerInDocuments(await project(dir), 'Q-1', o, f.ui);
    expect(f.seen.texts[0]).toContain('`fix/booking-limit`: At most five');
    expect(read(dir, 'ROADMAP.md')).toMatch(/feat\/booking-list` \| List \|\n\| `fix\/booking-limit` \| At most five \|/);
    expect(result.text).toContain('Choose "New plan" for it');
    expect(openQuestions(dir)[0]).toMatchObject({ branch: 'fix/booking-limit', answer: 'Five', blocks: false });
    expect(openQuestions(dir)[0].needs).toBeUndefined();
  });

  it('waits until the documents are finished', async () => {
    begun(asks(waits('Limit?'), ['feat/booking-list']));
    const dir = folder();
    await start(dir, { replies: [...later], asks: ['y', 'w', 'n', 'n', 'r'], confirms: [true, null] });
    const result = await answerInDocuments(await project(dir), 'Q-1', o, full().ui);
    expect(result).toMatchObject({ code: 1, text: expect.stringContaining('Continue the project first') });
  });
});
