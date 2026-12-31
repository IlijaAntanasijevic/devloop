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
import type { Outcome, Project, Ui } from '../debate/main.ts';
import type { Deps, State } from '../debate/types.ts';
import { App } from '../terminal/app.tsx';
import { toState } from '../terminal/setup.ts';
import type { Choice, Context } from '../terminal/setup.ts';
import { finding, impl, makeDeps, ok, question, review } from './harness.ts';

afterEach(cleanup);

const PLAN = '## Rules\n\n- r\n\n## Acceptance criteria\n\n- a\n\n## Paths\n\n- `src/a.ts`\n';
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const KEY = { up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', enter: '\r', esc: '\x1b', tab: '\t', back: '\x7f', pageDown: '\x1b[6~', end: '\x1b[F' };

function context(o: Partial<Project> = {}, flags = {}): Context {
  const root = mkdtempSync(join(tmpdir(), 'app-'));
  const project: Project = { root, cfg: { ...DEFAULTS, verify: 'true' }, branch: 'feat/invoices', dir: join(root, '.debate/feat/invoices'), problem: null, ...o };
  return { project, flags, plans: [{ path: 'docs/plans/feat/invoices.md', text: PLAN }, { path: 'docs/plans/old.md', text: PLAN }] };
}

type Start = (context: Context, choice: Choice, ui: Ui) => Promise<Outcome>;
function open(o: { context?: Context; plan?: string; start?: Start; columns?: number; rows?: number } = {}) {
  const first = o.context ?? context();
  const starts: Choice[] = [];
  const app = render(
    <App first={first} plan={o.plan} load={async () => first} start={(c, choice, ui) => {
      starts.push(choice);
      return o.start?.(c, choice, ui) ?? new Promise(() => {});
    }} />,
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
    return { code: s.phase === 'done' ? 0 : 2, text: `Outcome: ${s.phase}` };
  } catch (e) {
    if (!(e instanceof Pause)) throw e;
    save(state);
    c.project.saved = structuredClone(state);
    return { code: 2, text: `Paused: ${e.message}.` };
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
    await a.press(KEY.down, KEY.down, KEY.enter);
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
    expect(a.screen()).toContain('› Memory');
  });
});

describe('settings', () => {
  it('open at once for a plan from the command line; the choice goes to the run', async () => {
    const a = open({ plan: 'docs/plans/old.md' });
    await a.press();
    expect(a.screen()).toContain('docs/plans/old.md');
    // Profile, then the effort of the implementer.
    await a.press(KEY.down, KEY.left);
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
    await a.press(KEY.down, KEY.right, '?', KEY.esc);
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
