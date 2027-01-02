// The full-screen terminal with a fake debate behind it: what the owner sees and what each key does.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { runDebate } from '../debate/loop.ts';
import { renderReport } from '../debate/report.ts';
import { Pause } from '../debate/types.ts';
import type { Outcome, Project, Ui } from '../debate/project.ts';
import type { Deps, State } from '../debate/types.ts';
import { App } from '../terminal/app.tsx';
import type { AppProps } from '../terminal/app.tsx';
import { firstChoice, toState } from '../terminal/setup.ts';
import type { Choice, Context } from '../terminal/setup.ts';
import { listNotes, openMemory } from '../plan/memory.ts';
import type { OpenQuestion } from '../plan/questions.ts';
import { blocks, impl, makeDeps, ok, question, review, waits } from './harness.ts';

afterEach(cleanup);

const PLAN = '## Rules\n\n- r\n\n## Acceptance criteria\n\n- a\n\n## Paths\n\n- `src/a.ts`\n';
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const KEY = { up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', enter: '\r', esc: '\x1b', tab: '\t', back: '\x7f', pageDown: '\x1b[6~', end: '\x1b[F' };

function context(o: Partial<Project> = {}, flags = {}): Context {
  const root = mkdtempSync(join(tmpdir(), 'app-'));
  const project: Project = { root, cfg: { ...DEFAULTS, verify: 'true' }, branch: 'feat/invoices', dir: join(root, '.debate/feat/invoices'), problem: null, open: [], unfinished: [], roadmap: [], git: true, documents: 'done', changing: false, missing: [], ...o };
  return { project, flags, plans: [{ path: 'docs/plans/feat/invoices.md', text: PLAN }, { path: 'docs/plans/old.md', text: PLAN }] };
}

const never = () => new Promise<never>(() => {});
type Start = (context: Context, choice: Choice, ui: Ui) => Promise<Outcome>;
type Jobs = Partial<Pick<AppProps, 'startPlan' | 'startAnswer' | 'startProject' | 'startIdea' | 'startStep' | 'startFinish' | 'startMvp' | 'setLater'>>;
function open(o: { context?: Context; plan?: string; start?: Start; columns?: number; rows?: number } & Jobs = {}) {
  const first = o.context ?? context();
  const starts: Choice[] = [];
  const app = render(
    <App first={first} plan={o.plan} load={async () => first} start={(c, choice, ui) => {
      starts.push(choice);
      return o.start?.(c, choice, ui) ?? new Promise(() => {});
    }} startPlan={o.startPlan ?? never} startAnswer={o.startAnswer ?? never} startProject={o.startProject ?? never} startIdea={o.startIdea ?? never} startStep={o.startStep ?? never} startFinish={o.startFinish ?? never} startMvp={o.startMvp ?? never} setLater={o.setLater ?? never} />,
  );
  const size = (columns: number, rows: number) => {
    Object.defineProperty(app.stdout, 'columns', { value: columns, configurable: true });
    Object.defineProperty(app.stdout, 'rows', { value: rows, configurable: true });
    app.stdout.emit('resize');
  };
  if (o.columns) size(o.columns, o.rows ?? 24);
  const press = async (...keys: string[]) => {
    await tick();
    for (const k of keys) {
      app.stdin.write(k);
      await tick();
    }
  };
  return { ...app, press, size, starts, screen: () => app.lastFrame()! };
}

const entry = (o: Partial<OpenQuestion> = {}): OpenQuestion => ({
  id: 'Q-1', question: 'Limit?', options: question('').options, branch: 'feat/invoices', blocks: false, why: '', sensitive: '', now: 'ten', files: undefined, answer: '', ...o,
});

// A real loop over fake agents, so the screen gets the calls in their real order.
const debate = (fake: ReturnType<typeof makeDeps>, wrap: (d: Deps) => Deps = (d) => d): Start => async (c, choice, ui) => {
  const state = toState(c, choice, '/plug');
  const deps = ui.watch!(wrap({ ...fake.deps, ask: ui.ask, answer: ui.answer, log: ui.log, waitUntil: ui.waitUntil }), state);
  const save = (s: State) => {
    mkdirSync(c.project.dir, { recursive: true });
    writeFileSync(join(c.project.dir, 'report.md'), renderReport(s));
  };
  try {
    const s = await runDebate(state, ['src/a.ts'], deps);
    save(s);
    c.project.saved = s;
    return { code: s.phase === 'done' ? 0 : 2, report: true, text: `Outcome: ${s.phase}` };
  } catch (e) {
    if (!(e instanceof Pause)) throw e;
    save(state);
    c.project.saved = structuredClone(state);
    return { code: 2, report: true, text: `Paused: ${e.message}.` };
  }
};


// Holds one agent until the test lets it go.
function hold(name: string) {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const wrap = (d: Deps): Deps => ({
    ...d,
    async callAgent(req) {
      if (req.name === name) await gate;
      return d.callAgent(req);
    },
  });
  return { wrap, release: async () => (release(), tick()) };
}

describe('home', () => {
  it('opens a screen with the arrows and enter, and esc goes back', async () => {
    const a = open();
    await a.press();
    expect(a.screen()).toContain('› New debate');
    expect(a.screen()).not.toContain('Resume');
    await a.press(KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter);
    expect(a.screen()).toContain('devloop  config');
    expect(a.screen()).toContain('mainBranch: main');
    await a.press(KEY.esc, '?');
    expect(a.screen()).toContain('devloop  help');
    await a.press(KEY.esc);
    expect(a.screen()).toContain('› New debate');
  });

  it('a project that cannot run a debate says why and offers no start, also with a plan from the command line', async () => {
    const a = open({ context: context({ problem: 'No verify command; run /devloop:init.' }), plan: 'docs/plans/old.md' });
    await a.press();
    expect(a.screen()).toContain('! No verify command; run /devloop:init.');
    expect(a.screen()).not.toContain('New debate');
    expect(a.screen()).toContain('› New plan');
  });
});

describe('planning', () => {
  const roadmap = [{ name: 'Phase 1', text: '', branches: ['feat/invoice-list', 'feat/invoice-export'] }];

  it('starts for a branch of the roadmap, or all of its phase; a ready plan opens the settings of its debate', async () => {
    const jobs: unknown[] = [];
    const a = open({ context: context({ roadmap }), startPlan: async (_c, job) => (jobs.push(job), { code: 0, text: 'ready', plan: 'docs/plans/old.md' }) });
    await a.press(KEY.down, KEY.enter);
    expect(a.screen()).toMatch(/plan +‹feat\/invoice-list›/);
    expect(a.screen()).toContain('Phase 1: 2 branches, 2 without a plan.');
    await a.press(KEY.down, KEY.right, KEY.down, KEY.tab, KEY.left);
    expect(a.screen()).toMatch(/how many +all 2 branches of the phase/);
    expect(a.screen()).toMatch(/model and effort +opus +‹medium›/);
    await a.press(KEY.enter);
    expect(jobs).toEqual([]);
    await a.press(KEY.enter);
    expect(jobs).toEqual([{ phase: roadmap[0], branches: ['feat/invoice-list', 'feat/invoice-export'], agent: { model: 'opus', effort: 'medium' } }]);
    expect(a.screen()).toContain('Start the debate');
    expect(a.screen()).toContain('docs/plans/old.md');
  });

  it('works on the main branch and without a roadmap: only a task you describe', async () => {
    const jobs: unknown[] = [];
    const a = open({ context: context({ branch: 'main', problem: 'not on main' }), startPlan: async (_c, job) => (jobs.push(job), { code: 2, text: 'Paused: x.' }) });
    await a.press(KEY.enter);
    expect(a.screen()).toContain('a task you describe');
    expect(a.screen()).toContain('ROADMAP.md names no branches');
    await a.press(KEY.enter, KEY.enter);
    expect(jobs).toMatchObject([{ branches: [] }]);
    // Not a debate, so no report under it.
    expect(a.screen()).toContain('Paused: x.');
    expect(a.screen()).not.toContain('No debate on this branch yet.');
  });

  it('an unfinished plan is on the first screen and goes on by its branch', async () => {
    const jobs: unknown[] = [];
    const a = open({ context: context({ unfinished: [{ branch: 'feat/invoice-list', detail: 'waits for your answer: Q-1' }] }), startPlan: (_c, job) => (jobs.push(job), never()) });
    await a.press(KEY.down);
    expect(a.screen()).toContain('› Continue the plan feat/invoice-list  waits for your answer: Q-1');
    await a.press(KEY.enter);
    expect(jobs).toEqual(['feat/invoice-list']);
  });

  it('a whole text is read, then accepted or changed in your own words', async () => {
    const answers: unknown[] = [];
    const a = open({ startPlan: async (_c, _job, ui) => {
      for (let i = 0; i < 2; i++) answers.push(await ui.confirm('Plan of feat/x', '## Rules\n\n- one per month'));
      return { code: 0, text: 'ok' };
    } });
    await a.press(KEY.down, KEY.enter, KEY.enter, KEY.enter);
    expect(a.screen()).toMatch(/Plan of feat\/x[\s\S]*Rules[\s\S]*- one per month[\s\S]*\[y\] accept/);
    await a.press('c', KEY.enter, 'two per month', KEY.enter, 'y', KEY.enter);
    expect(answers).toEqual(['two per month', true]);
  });
});

describe('a project from zero', () => {
  const begin = [KEY.down, KEY.enter];
  const fresh = (o: Partial<Project> = {}) => context({ documents: 'none', ...o });
  const CTRL_D = '\x04';

  it('in a folder without git it is the only thing to start', async () => {
    const a = open({ context: fresh({ git: false, branch: '', problem: 'This folder is not a git repo yet.' }) });
    await a.press();
    expect(a.screen()).toContain('! This folder is not a git repo yet.');
    expect(a.screen()).toContain('› New project  from an idea to the first branch');
    for (const x of ['New plan', 'New debate', 'Config']) expect(a.screen()).not.toContain(x);
  });

  it('the choice before the start goes to the job, and an interrupted one goes on without it', async () => {
    const jobs: unknown[] = [];
    const startProject: AppProps['startProject'] = async (_c, x) => (jobs.push(x), { code: 0, text: 'The documents are ready.' });
    const a = open({ context: fresh(), startProject });
    await a.press(...begin);
    expect(a.screen()).toMatch(/small choices +‹proposals I read in the text›/);
    await a.press(KEY.right, KEY.down, KEY.right);
    expect(a.screen()).toContain('more than 100');
    expect(a.screen()).toContain('A part of your idea then leaves this computer');
    await a.press(KEY.enter, KEY.enter);
    expect(jobs).toEqual([{ small: 'ask', similar: true, model: 'opus', effort: 'high' }]);
    expect(a.screen()).toContain('The documents are ready.');
    const b = open({ context: fresh({ documents: 'started' }), startProject });
    await b.press(KEY.down);
    expect(b.screen()).toContain('› Continue the project');
    await b.press(KEY.enter);
    expect(jobs[1]).toBeNull();
  });

  // Asks for one text or list and shows what came back.
  const asking = (ask: (ui: Parameters<AppProps['startProject']>[2]) => Promise<unknown>) => {
    const got: unknown[] = [];
    const a = open({ context: fresh(), startProject: async (_c, _x, ui) => (got.push(await ask(ui)), { code: 0, text: 'end' }) });
    return { ...a, got, begin: () => a.press(...begin, KEY.enter, KEY.enter) };
  };

  it('long text: enter is a new line, the arrows go through the lines, ctrl+d sends', async () => {
    const a = asking((ui) => ui.write('Your idea', 'Anything.'));
    await a.begin();
    expect(a.screen()).toContain('ctrl+d send');
    // An empty text is not sent.
    await a.press(CTRL_D);
    expect(a.got).toEqual([]);
    await a.press('one', KEY.enter, 'three', KEY.up, KEY.end, KEY.enter, 'two?', KEY.down, KEY.end, '!');
    expect(a.screen()).toMatch(/one *\n *two\? *\n *three!▌/);
    // Escape does not throw away what is written.
    await a.press(KEY.esc, '\x1b[200~\nfour\r\nfive\x1b[201~', CTRL_D);
    expect(a.got).toEqual(['one\ntwo?\nthree!\nfour\nfive']);
  });

  it('escape goes back from an empty text', async () => {
    const a = asking((ui) => ui.write('Your idea', 'Anything.'));
    await a.begin();
    await a.press(KEY.esc);
    expect(a.got).toEqual([null]);
  });

  it('a text longer than the window keeps the cursor in view', async () => {
    const a = asking((ui) => ui.write('Your idea', 'Anything.'));
    a.size(60, 16);
    await a.begin();
    await a.press(`\x1b[200~${Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')}\x1b[201~`);
    expect(a.screen()).toContain('line 39▌');
    expect(a.screen()).not.toContain('line 3 ');
    expect(a.screen().split('\n').length).toBeLessThanOrEqual(16);
  });

  it('a list: space turns a line on, a all of them, with the sum below; escape stops', async () => {
    const list = [{ label: 'src/**', detail: '3 files', on: false }, { label: 'docs/**', on: true }];
    const ask = (ui: Parameters<AppProps['startProject']>[2]) => ui.pick('What to read', 'Only reads.', list, (chosen) => `chosen: ${chosen.length}`);
    const a = asking(ask);
    await a.begin();
    expect(a.screen()).toMatch(/› \[ \] src\/\*\* {2}3 files\n +\[x\] docs/);
    await a.press(' ', KEY.down, ' ');
    expect(a.screen()).toContain('chosen: 1');
    await a.press(KEY.enter);
    expect(a.got).toEqual([[0]]);
    const b = asking(ask);
    await b.begin();
    await b.press('a', KEY.enter);
    expect(b.got).toEqual([[0, 1]]);
    const c = asking(ask);
    await c.begin();
    await c.press(KEY.esc);
    expect(c.got).toEqual([null]);
  });
});

describe('open questions', () => {
  it('a list with what holds for now; enter answers one', async () => {
    const ids: string[] = [];
    const all = [entry(), entry({ id: 'Q-2', question: 'Who?', sensitive: 'access' }), entry({ id: 'Q-3', question: 'Done?', answer: 'yes' })];
    const a = open({ context: context({ open: all }), startAnswer: async (_c, id) => (ids.push(id), { code: 0, text: 'Q-2 is closed' }) });
    await a.press(KEY.down, KEY.down);
    expect(a.screen()).toContain('› Open questions (3)  1 answered in the file');
    await a.press(KEY.enter, KEY.down);
    expect(a.screen()).toContain('Q-1 Limit?  feat/invoices, for now: ten');
    expect(a.screen()).toContain('› Q-2 Who?  feat/invoices, needed before the merge (access)');
    await a.press(KEY.enter);
    expect(ids).toEqual(['Q-2']);
    expect(a.screen()).toContain('Q-2 is closed');
  });

  it('a plan with a blocking question does not start', async () => {
    const a = open({ context: context({ open: [entry({ blocks: true, now: 'nothing, the plan waits' })] }), plan: 'docs/plans/feat/invoices.md' });
    await a.press(KEY.enter, KEY.enter, KEY.enter);
    expect(a.starts).toEqual([]);
    expect(a.screen()).toContain('cannot start before you answer Q-1 (Limit?)');
  });

  it('a branch that waits for an answer of the documents cannot be planned', async () => {
    const roadmap = [{ name: 'Phase 1', text: '', branches: ['feat/invoice-list', 'feat/invoice-export'] }];
    const jobs: unknown[] = [];
    const a = open({ context: context({ roadmap, open: [entry({ branch: 'project', blocks: true, needs: ['feat/invoice-list'] })] }), startPlan: (_c, job) => (jobs.push(job), never()) });
    await a.press(KEY.down, KEY.enter, KEY.enter, KEY.enter);
    expect(a.screen()).toContain('This cannot be planned before you answer Q-1 (Limit?).');
    expect(jobs).toEqual([]);
    // The next branch does not rest on it.
    await a.press(KEY.up, KEY.up, KEY.up, KEY.right, KEY.enter, KEY.enter);
    expect(jobs).toMatchObject([{ branches: ['feat/invoice-export'] }]);
  });

  it('l on the config screen changes what answering later does', async () => {
    const ways: string[] = [];
    const a = open({ setLater: (_c, way) => void ways.push(way) });
    await a.press(KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter);
    expect(a.screen()).toContain('A question you answer later: asks every time how to go on.');
    await a.press('l');
    expect(ways).toEqual(['recommendation']);
  });
});

describe('after the documents', () => {
  it('the first screen offers what is missing, a change of the idea and the setup', async () => {
    const started: string[] = [];
    const jobs = { startStep: async (_c: Context, s: string) => (started.push(s), { code: 0, text: 'ok' }), startIdea: async () => (started.push('idea'), { code: 0, text: 'ok' }) };
    const a = open({ context: context({ missing: ['skills', 'start'] }), ...jobs });
    await a.press();
    expect(a.screen()).toMatch(/Change the idea[\s\S]*Project skills[\s\S]*Start files[\s\S]*Config[\s\S]*Setup/);
    expect(a.screen()).not.toContain('New project');
    await a.press(KEY.down, KEY.down, KEY.enter, KEY.esc, KEY.down, KEY.down, KEY.down, KEY.enter);
    expect(started).toEqual(['idea', 'skills']);
  });

  it('an unfinished project goes on or starts over, without a change of the idea', async () => {
    const a = open({ context: context({ documents: 'started' }) });
    await a.press();
    expect(a.screen()).toMatch(/Continue the project[\s\S]*New project +starts over/);
    expect(a.screen()).not.toContain('Change the idea');
    const b = open({ context: context({ changing: true }) });
    await b.press();
    expect(b.screen()).toContain('Continue the change');
  });
});

describe('settings', () => {
  it('open at once for a plan from the command line; the choice goes to the run', async () => {
    const a = open({ plan: 'docs/plans/old.md' });
    await a.press();
    expect(a.screen()).toContain('docs/plans/old.md');
    // Profile, then the effort of the implementer.
    await a.press(KEY.down, KEY.down, KEY.left);
    expect(a.screen()).toMatch(/profile +‹economy›/);
    await a.press(KEY.down, KEY.tab, KEY.right);
    expect(a.screen()).toMatch(/implementer +sonnet +‹high›/);
    expect(a.screen()).toContain('economy, changed');
    // The first enter only goes to the start line.
    await a.press(KEY.enter);
    expect(a.starts).toEqual([]);
    await a.press(KEY.enter);
    expect(a.starts).toMatchObject([{ resume: false, plan: 'docs/plans/old.md', profile: 'economy', agents: { implementer: { model: 'sonnet', effort: 'high' } } }]);
  });

  it('keeps the choice while the help is open', async () => {
    const a = open({ plan: 'docs/plans/old.md' });
    await a.press(KEY.down, KEY.down, KEY.right, '?', KEY.esc);
    expect(a.screen()).toMatch(/profile +max/);
  });
});

describe('run', () => {
  const begin = [KEY.enter, KEY.enter];

  it('a question: nothing is chosen at first, a key only moves the choice, and enter sends it', async () => {
    const fake = makeDeps({ agents: { implementer: (i) => ok(i === 0 ? { questions: [question('Q1?'), question('Q2?')] } : impl()) } });
    const a = open({ plan: 'docs/plans/old.md', start: debate(fake) });
    await a.press(...begin, KEY.enter);
    expect(a.screen()).toContain('implementer asks, question 1 of 2');
    // 's' alone would end the debate for good.
    await a.press('s');
    expect(a.screen()).toContain('› [s] stop the debate');
    await a.press('2', KEY.enter);
    expect(a.screen()).toContain('question 2 of 2');
    // Letters that are keys of the run screen belong to the text.
    await a.press('o', KEY.enter, 'pv?s', KEY.left, KEY.back, 'x', KEY.enter);
    expect(a.screen()).toContain('Outcome: done');
    await a.press(KEY.end);
    expect(a.screen()).toContain('Implementation · 1 · implementer · Q1? · B: option b');
    expect(a.screen()).toContain('Implementation · 1 · implementer · Q2? · pvxs');
  });

  it('a question says whether it blocks and is sensitive; a asks back, l answers later', async () => {
    const q = waits('Who sees it?', { why: 'the list works without it', sensitive: 'access', strictest: 'nobody' });
    const fake = makeDeps({ agents: { implementer: (i) => ok(i === 0 ? { questions: [q, blocks('Base?')] } : i === 1 ? { answer: 'Because of the law.' } : impl()) } });
    const a = open({ plan: 'docs/plans/old.md', start: debate(fake) });
    await a.press(...begin);
    expect(a.screen()).toContain('Does not block: the list works without it. Sensitive: access. Until you answer: nobody.');
    await a.press('a', KEY.enter, 'why?', KEY.enter);
    expect(a.screen()).toMatch(/question 1 of 2[\s\S]*You: why\?\n[\s\S]*implementer: Because of the law\./);
    await a.press('l', KEY.enter);
    expect(fake.list.size).toBe(1);
    expect(a.screen()).toContain('Blocks: all depends on it.');
    // The only one left: later saves and stops.
    await a.press('l', KEY.enter);
    expect(a.screen()).toContain('Paused: a question that blocks the work waits for your answer (Q-2).');
  });

  it('w: the first time it asks how the work goes on, and questions that can wait do not stop it', async () => {
    const critic = hold('critic');
    const fake = makeDeps({ agents: { critic: (i) => ok(i === 0 ? { ...review(), questions: [waits('Later?')] } : review()) } });
    const a = open({ plan: 'docs/plans/old.md', start: debate(fake, critic.wrap) });
    await a.press(...begin, 'w');
    expect(a.screen()).toContain('How does the work go on without an answer?');
    await a.press('o', KEY.enter);
    expect(a.screen()).toContain('you are away  [w] back');
    await critic.release();
    await tick();
    expect(a.screen()).toContain('Outcome: done');
    expect([...fake.list.values()].map((x) => x.way)).toEqual(['leave-out']);
  });

  it('stop on a question ends the debate; only a new one is offered after it', async () => {
    const a = open({ plan: 'docs/plans/old.md', start: debate(makeDeps({ agents: { implementer: () => ok({ questions: [question('Q1?')] }) } })) });
    await a.press(...begin, 's', KEY.enter);
    expect(a.screen()).toContain('Outcome: stopped');
    await a.press(KEY.esc);
    expect(a.screen()).not.toContain('Resume');
    expect(a.screen()).toContain('New debate');
  });

  it('questions of the two parallel reviewers come one after the other', async () => {
    const asks = (text: string) => (i: number) => ok(i === 0 ? { ...review(), questions: [question(text)] } : review());
    const a = open({ plan: 'docs/plans/old.md', start: debate(makeDeps({ agents: { 'reviewer-security': asks('SEC?'), 'reviewer-arch': asks('ARCH?') } })) });
    await a.press(...begin);
    expect(a.screen()).toContain('SEC?');
    expect(a.screen()).not.toContain('ARCH?');
    await a.press('1', KEY.enter);
    expect(a.screen()).toContain('ARCH?');
    // The choice of the first question does not stay for the second.
    await a.press(KEY.enter);
    expect(a.screen()).toContain('ARCH?');
    await a.press('1', KEY.enter);
    expect(a.screen()).toContain('Outcome: done');
  });

  it('p finishes the step and stops; resume goes on without repeating it', async () => {
    const critic = hold('critic');
    const fake = makeDeps();
    const a = open({ plan: 'docs/plans/old.md', start: debate(fake, critic.wrap) });
    await a.press(...begin);
    expect(a.screen()).toMatch(/✓ Implement +● Critique/);
    expect(a.screen()).toContain('● critic');
    await a.press('p');
    expect(a.screen()).toContain('pausing after this step');
    await critic.release();
    expect(a.screen()).toContain('Paused: you paused it.');
    expect(fake.events).toEqual(['call:implementer', 'call:implementer', 'verify', 'call:critic']);
    await a.press(KEY.esc);
    expect(a.screen()).toContain('› Resume the debate  Review, round 1');
    await a.press(KEY.enter);
    expect(a.screen()).toContain('resume: Review, round 1');
    await a.press(...begin);
    expect(a.screen()).toContain('Outcome: done');
    expect(fake.events.filter((e) => e === 'call:critic')).toHaveLength(1);
  });

  it('p twice goes on', async () => {
    const critic = hold('critic');
    const a = open({ plan: 'docs/plans/old.md', start: debate(makeDeps(), critic.wrap) });
    await a.press(...begin, 'p', 'p');
    await critic.release();
    await tick();
    expect(a.screen()).toContain('Outcome: done');
  });

  it('a usage limit shows the countdown, and p ends the wait at once', async () => {
    const resetsAt = Date.now() + 3_600_000;
    const fake = makeDeps({ limits: () => ({ fiveHour: { percent: 93, resetsAt, rejected: false }, weekly: { percent: 39, resetsAt, rejected: false } }) });
    const a = open({ plan: 'docs/plans/old.md', start: debate(fake) });
    await a.press(...begin);
    expect(a.screen()).toMatch(/The 5-hour usage limit is at 93%\. Waiting until \d\d:\d\d, 1h 0m/);
    // One empty line between the two limits.
    expect(a.screen()).toMatch(/5h limit █████████░  93%  resets \d\d:\d\d *\n *\n *week     ████░░░░░░  39%/);
    await a.press('p');
    await tick(1100);
    expect(a.screen()).toContain('Paused: you paused it.');
    expect(fake.calls).toEqual([]);
  });

  it('shows the tools of a running agent; v also shows input, output and its words, without escape codes', async () => {
    const critic = hold('critic');
    const start: Start = (c, choice, ui) => {
      const run = debate(makeDeps(), critic.wrap)(c, choice, ui);
      setTimeout(() => {
        const l = ui.listen('critic');
        l.tool('Grep tenantId · 45k tokens in context');
        l.detail!('input', 'pattern: tenantId\npath: src');
        l.detail!('result', 'src/a.ts:1\nsrc/b.ts:2\x1b[2J\x1b]52;c;aGk=\x07');
        l.detail!('text', 'The filter is missing.');
      }, 20);
      return run;
    };
    const a = open({ plan: 'docs/plans/old.md', start });
    await a.press(...begin);
    expect(a.screen()).toMatch(/● critic {2}0s {2}45k tokens in context\n +Grep tenantId\n +thinking…/);
    expect(a.screen()).not.toContain('src/b.ts');
    await a.press('v');
    for (const text of ['path: src', 'src/b.ts:2', 'The filter is missing.']) expect(a.screen()).toContain(text);
    expect(a.screen()).not.toMatch(/\x1b\[2J|\x1b\]/);
    await a.press('?');
    expect(a.screen()).toContain('devloop  help');
    await a.press(KEY.esc);
    expect(a.screen()).toContain('● critic');
  });

  it('a red verify has its own sign and the path to the log', async () => {
    const critic = hold('critic');
    const a = open({ plan: 'docs/plans/old.md', start: debate(makeDeps({ verify: [false] }), critic.wrap) });
    await a.press(...begin);
    expect(a.screen()).toMatch(/✗ verify {2}0s {2}red/);
  });
});

describe('window size', () => {
  const lines = (s: string) => s.split('\n');
  it.each([[24, 9], [40, 14], [80, 24], [200, 60]])('%i by %i: nothing is wider or taller, and the keys stay visible', async (columns, rows) => {
    const critic = hold('critic');
    const a = open({ plan: 'docs/plans/old.md', columns, rows, start: debate(makeDeps(), critic.wrap) });
    const fits = (key: string) => {
      expect(lines(a.screen()).length).toBeLessThanOrEqual(rows);
      expect(Math.max(...lines(a.screen()).map((l) => [...l].length))).toBeLessThanOrEqual(columns);
      expect(a.screen()).toContain(key);
    };
    await a.press();
    fits('↑↓ move');
    await a.press(KEY.enter);
    fits('Start the debate');
    await a.press(KEY.enter);
    fits('[p] pause');
    expect(a.screen()).toContain('● critic');
  });

  it('a resize during a run draws the same screen in the new size', async () => {
    const a = open({ plan: 'docs/plans/old.md', columns: 100, rows: 30, start: debate(makeDeps(), hold('critic').wrap) });
    await a.press(KEY.enter, KEY.enter);
    a.size(30, 16);
    await tick();
    expect(a.screen()).toContain('● critic');
    expect(Math.max(...lines(a.screen()).map((l) => [...l].length))).toBeLessThanOrEqual(30);
  });

  it('a question longer than the window scrolls to the chosen answer and back to its start', async () => {
    const long = { question: `START ${'word '.repeat(80)}`, options: [{ label: 'A', description: 'first' }, { label: 'B', description: 'second' }] };
    const a = open({ plan: 'docs/plans/old.md', columns: 40, rows: 16, start: debate(makeDeps({ agents: { implementer: () => ok({ questions: [long] }) } })) });
    await a.press(KEY.enter, KEY.enter);
    expect(a.screen()).toContain('START');
    expect(a.screen()).not.toContain('[1] A');
    await a.press(KEY.pageDown);
    expect(a.screen()).not.toContain('START');
    await a.press('2');
    expect(a.screen()).toContain('› [2] B');
    expect(a.screen()).toContain('second');
  });
});

describe('memory', () => {
  it('m during a run saves a rule, its reason and its place, while the agents go on', async () => {
    const fake = makeDeps();
    const critic = hold('critic');
    const a = open({ plan: 'docs/plans/old.md', start: debate(fake, critic.wrap), columns: 100, rows: 30 });
    await a.press(KEY.enter, KEY.enter, 'm');
    expect(a.screen()).toContain('One short rule in your own words.');
    await a.press('Is it m? Yes.', KEY.enter);
    expect(a.screen()).toContain('Why? Enter on an empty line');
    await a.press(KEY.enter, 'p', KEY.enter);
    expect(fake.deps.memory.list()).toMatchObject([{ id: 'project/is-it-m-yes', rule: 'Is it m? Yes.', reason: '', from: 'you' }]);
    expect(a.screen()).toContain('Saved: Is it m? Yes.');
    // Escape and "go back" save nothing.
    await a.press('m', KEY.esc, 'c', KEY.enter);
    expect(fake.deps.memory.list()).toHaveLength(1);
    await critic.release();
    await a.press();
    expect(a.screen()).toContain('Outcome: done');
  });

  it('the screen adds, changes, moves and removes a note', async () => {
    const c = context();
    openMemory(c.project.root).add('project', { rule: 'Money is in cents.', reason: '', from: 'you' });
    const notes = () => listNotes(c.project.root).map((n) => [n.id, n.rule, n.reason]);
    const a = open({ context: c, columns: 100, rows: 30 });
    await a.press(KEY.down, KEY.down, KEY.down, KEY.enter);
    expect(a.screen()).toContain('devloop  memory');
    expect(a.screen()).toMatch(/Rules of this project \(\.claude\/devloop\/memory\): \d+ of 4000 characters/);
    await a.press(KEY.down, KEY.enter, 'e', KEY.enter, ' Always?', KEY.enter);
    expect(notes()).toEqual([['project/money-is-in-cents', 'Money is in cents. Always?', '']]);
    await a.press(KEY.down, KEY.enter, 'w', KEY.enter, 'rounding', KEY.enter, KEY.down, KEY.enter, 'm', KEY.enter);
    expect(notes()).toEqual([['habits/money-is-in-cents-always', 'Money is in cents. Always?', 'rounding']]);
    await a.press(KEY.down, KEY.enter, 'r', KEY.enter, 'n', KEY.enter);
    expect(notes()).toHaveLength(1);
    await a.press(KEY.down, KEY.enter, 'r', KEY.enter, 'y', KEY.enter);
    expect(notes()).toEqual([]);
    await a.press('?');
    expect(a.screen()).toContain('devloop  help');
    await a.press(KEY.esc, KEY.esc);
    expect(a.screen()).toContain('New debate');
  });

  it('over the limit the note is saved, and a list offers what to remove', async () => {
    const c = context();
    const m = openMemory(c.project.root);
    for (const n of [1, 2, 3, 4]) m.add('project', { rule: `${n} ${'x'.repeat(990)}`, reason: '', from: 'you' });
    const a = open({ context: c, columns: 120, rows: 40 });
    await a.press();
    expect(a.screen()).toMatch(/Memory {2}Rules of this project: \d+ of 4000 characters/);
    await a.press(KEY.down, KEY.down, KEY.down, KEY.enter, KEY.enter, `5 ${'y'.repeat(90)}`, KEY.enter, KEY.enter, 'p', KEY.enter);
    expect(a.screen()).toContain('The notes are over their limit');
    expect(listNotes(c.project.root)).toHaveLength(5);
    await a.press(' ', KEY.enter);
    expect(listNotes(c.project.root)).toHaveLength(4);
  });
});

describe('code to look at and a first version', () => {
  it('a point opens its guide, and r takes it off the list', async () => {
    const c = context();
    const point = { branch: 'feat/a', date: '2027-01-02', why: ['The first change of payments'], topics: ['payments'], covers: ['feat/a'], files: [{ path: 'src/pay.ts', lines: 90, topic: 'payments' }], more: 0, minutes: 5, watch: ['Payments: charge once.'], rejected: [] };
    mkdirSync(join(c.project.root, '.debate'), { recursive: true });
    writeFileSync(join(c.project.root, '.debate/reviews.json'), JSON.stringify({ unseen: { 'feat/a': point.files }, looked: {}, points: [point] }));
    const a = open({ context: c });
    await a.press();
    expect(a.screen()).toContain('Code to look at (1)');
    await a.press(KEY.down, KEY.enter);
    expect(a.screen()).toMatch(/feat\/a, about 5 minutes[\s\S]*The first change of payments/);
    await a.press(KEY.enter);
    expect(a.screen()).toContain('1. src/pay.ts (90 lines, payments)');
    await a.press('r');
    expect(a.screen()).not.toContain('Code to look at');
  });

  it('after a short debate the first screen offers the rest, and the settings switch it off for one debate', async () => {
    const c = context();
    c.project.cfg = { ...c.project.cfg, mvp: true };
    const saved = { ...toState(c, { ...firstChoice(c) }, '/plug'), phase: 'done' as const };
    const a = open({ context: { ...c, project: { ...c.project, saved } } });
    await a.press();
    expect(a.screen()).toMatch(/Finish the review[\s\S]*New debate[\s\S]*Go on from the MVP/);
    const b = open({ context: c, plan: 'docs/plans/old.md' });
    await b.press();
    expect(b.screen()).not.toContain('reviewer-arch');
    await b.press(KEY.down, KEY.right);
    expect(b.screen()).toContain('reviewer-arch');
    await b.press(KEY.enter, KEY.enter);
    expect(b.starts[0].mvp).toBe(false);
  });
});
