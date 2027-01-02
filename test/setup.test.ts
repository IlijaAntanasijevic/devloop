import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { newState } from '../debate/loop.ts';
import type { Project } from '../debate/project.ts';
import type { State } from '../debate/types.ts';
import { change, firstChoice, hints, lines, planHints, planJob, firstPlan, changePlan, remember, toState, waitsFor } from '../terminal/setup.ts';
import type { OpenQuestion } from '../plan/questions.ts';
import type { Context, Flags } from '../terminal/setup.ts';
import { configText, markdownLines } from '../terminal/pages.ts';
import { phases, summary } from '../terminal/view.ts';
import { decision, finding, impl, judgement, question, review } from './harness.ts';
import { write } from './gitrepo.ts';

const { profiles } = DEFAULTS.debate;
function context(o: Partial<Project> = {}, flags: Flags = {}): Context {
  const root = mkdtempSync(join(tmpdir(), 'setup-'));
  const project = { root, cfg: DEFAULTS, branch: 'feat/a-b', dir: join(root, '.debate/feat/a-b'), problem: null, open: [], unfinished: [], roadmap: [], git: true, documents: 'done' as const, changing: false, missing: [], ...o };
  return { project, flags, plans: [{ path: 'new.md', text: 'PLAN new' }, { path: 'docs/plans/feat/a-b.md', text: 'PLAN payments' }] };
}
const saved = (o: Partial<State> = {}): State => ({
  ...newState('SAVED PLAN', 'feat/a-b', { profile: 'balanced', agents: profiles.balanced, budgetStepUsd: 30 }),
  phase: 'review', round: 2, sessions: { a: { id: 'x', started: true, costUsd: 47, skills: [] } }, nextBudgetAskUsd: 60, ...o,
});
const value = (c: Context, x: ReturnType<typeof firstChoice>, field: string) => lines(c, x).flatMap((l) => l.fields).find((f) => f.field === field)?.value;

describe('settings before a run', () => {
  it('start from the config, with the plan named after the branch', () => {
    const c = context();
    expect(firstChoice(c)).toEqual({ resume: false, plan: 'docs/plans/feat/a-b.md', profile: 'balanced', agents: profiles.balanced, budgetStepUsd: 30, showCost: false, keepAwake: true, away: '', mvp: false });
    expect(firstChoice(c, false, 'new.md').plan).toBe('new.md');
  });

  it('remember the last choice of the project; the plan only for its branch', () => {
    const c = context();
    let x = change(c, firstChoice(c), 'profile', 1);
    x = change(c, change(c, change(c, x, 'critic.model', 1), 'budget', 1), 'awake', 1);
    x = change(c, change(c, x, 'plan', 1), 'cost', 1);
    remember(c, x);
    expect(firstChoice(c)).toEqual(x);
    expect(x).toMatchObject({ plan: 'new.md', profile: 'max', budgetStepUsd: 35, showCost: true, keepAwake: false, agents: { critic: { model: 'fable', effort: 'xhigh' } } });
    const other = { ...c, project: { ...c.project, branch: 'feat/other-one' } };
    expect(firstChoice({ ...other, plans: [c.plans[1], c.plans[0]] }).plan).toBe('docs/plans/feat/a-b.md');
    // The command line wins.
    expect(firstChoice({ ...c, flags: { profile: 'economy' } })).toMatchObject({ profile: 'economy', agents: profiles.economy });
  });

  it('an unchanged table is not remembered, so a new value in the config counts; a broken file or an unknown profile is ignored', () => {
    const c = context();
    remember(c, firstChoice(c));
    const path = join(c.project.root, '.debate/setup.json');
    expect(JSON.parse(readFileSync(path, 'utf8'))).not.toHaveProperty('agents');
    writeFileSync(path, '{"profile":"gone","budgetStepUsd":5}');
    expect(firstChoice(c)).toMatchObject({ profile: 'balanced', budgetStepUsd: 30 });
    writeFileSync(path, '{');
    expect(firstChoice(c).profile).toBe('balanced');
  });

  it('a new profile resets the table; the budget step stays above zero', () => {
    const c = context();
    const own = change(c, firstChoice(c), 'judge.effort', 1);
    expect(value(c, own, 'profile')).toBe('balanced, changed');
    expect(change(c, own, 'profile', 1).agents).toEqual(profiles.max);
    let x = own;
    for (let i = 0; i < 10; i++) x = change(c, x, 'budget', -1);
    expect(x.budgetStepUsd).toBe(5);
    // The defaults themselves are never touched.
    expect(profiles.balanced.judge.effort).toBe('high');
  });

  it('the cost and its step are hidden until the owner turns the cost on', () => {
    const c = context({ saved: saved() });
    const x = firstChoice(c);
    expect(value(c, x, 'debate')).toBe('resume: Review, round 2');
    expect(value(c, x, 'budget')).toBeUndefined();
    const on = change(c, x, 'cost', 1);
    expect(value(c, on, 'debate')).toBe('resume: Review, round 2, $47.00');
    expect(value(c, on, 'budget')).toBe('$30');
    expect(firstChoice({ ...c, project: { ...c.project, cfg: { ...DEFAULTS, debate: { ...DEFAULTS.debate, showCost: true } } } }).showCost).toBe(true);
  });

  it('--effort and --security-effort show in the table and cannot be changed there', () => {
    const c = context({}, { effort: 'low', securityEffort: 'max' });
    const x = firstChoice(c);
    expect(value(c, x, 'critic.effort')).toBe('low');
    expect(value(c, x, 'reviewer-security.effort')).toBe('max');
    expect(change(c, x, 'critic.effort', 1)).toBe(x);
    expect(hints(c, x).join()).toMatch(/--effort.*--security-effort/);
  });

  it('suggests max for a risky plan, and says when there is no plan', () => {
    const c = context({}, { profile: 'balanced' });
    expect(hints(c, firstChoice(c))).toEqual(['The plan touches payments. The max profile is suggested for that.']);
    expect(hints(c, firstChoice(c, false, 'new.md'))).toEqual([]);
    const none = { ...c, plans: [] };
    expect(hints(none, firstChoice(none))[0]).toContain('Rules, Acceptance criteria, Paths');
    expect(change(none, firstChoice(none), 'plan', 1).plan).toBe('');
  });
});

describe('open questions before a run', () => {
  const entry = (o: Partial<OpenQuestion>): OpenQuestion => ({ id: 'Q-1', question: 'Limit?', options: [], branch: 'feat/a-b', blocks: false, why: '', sensitive: '', now: 'ten', answer: '', ...o });
  const x = (c: Context) => firstChoice(c, false, 'docs/plans/feat/a-b.md');

  it('only a blocking one of this branch holds the start; an answered one of a plan still does, because the plan is not finished', () => {
    const held = (e: Partial<OpenQuestion>) => {
      const c = context({ open: [entry(e)] });
      return waitsFor(c, x(c)).length > 0;
    };
    expect(held({ blocks: true, now: 'nothing, the plan waits', answer: 'yes' })).toBe(true);
    expect(held({ blocks: true, now: 'nothing, the debate waits' })).toBe(true);
    expect(held({ blocks: true, now: 'nothing, the debate waits', answer: 'yes' })).toBe(false);
    expect(held({})).toBe(false);
    expect(held({ blocks: true, now: 'nothing, the plan waits', branch: 'feat/other-one' })).toBe(false);
  });

  it('those on the same files are shown too, others are not', () => {
    const c = context({ open: [entry({ branch: 'feat/other-one', files: ['src/pay.ts'] }), entry({ id: 'Q-2', branch: 'feat/other-one', files: ['src/x.ts'] })] });
    c.plans[1].text = '## Paths\n- src/pay.ts';
    expect(hints(c, x(c)).join()).toMatch(/Q-1 Limit\? For now: ten/);
    expect(hints(c, x(c)).join()).not.toContain('Q-2');
  });

  it('being away is a choice for one run', () => {
    const c = context();
    const away = change(c, firstChoice(c), 'away', 1);
    expect(away.away).toBe('recommendation');
    remember(c, away);
    expect(firstChoice(c).away).toBe('');
  });
});

describe('settings of a new plan', () => {
  it('offers the branches without a plan and a task you describe', () => {
    const roadmap = [{ name: 'One', text: '', branches: ['feat/a-b', 'feat/a-c'] }, { name: 'Two', text: '', branches: ['feat/b-a'] }];
    const c = context({ roadmap });
    write(c.project.root, 'docs/plans/feat/a-b.md', 'x');
    const first = firstPlan(c);
    expect(first).toMatchObject({ what: 'feat/a-c', all: false, model: 'opus', effort: 'high' });
    expect(planHints(c, first)[0]).toBe('One: 2 branches, 1 without a plan.');
    const second = changePlan(c, first, 'what', 1);
    expect(planHints(c, second)[1]).toContain('The first plan of this phase');
    const own = changePlan(c, second, 'what', 1);
    expect(planJob(c, own)).toEqual({ phase: undefined, branches: [], agent: { model: 'opus', effort: 'high' } });
    expect(changePlan(c, own, 'what', 1).what).toBe('feat/a-c');
  });
});

describe('the state of a run', () => {
  it('a new debate takes the plan text, the table and the budget', () => {
    const c = context({ saved: saved() });
    const x = { ...firstChoice(c, false, 'new.md'), budgetStepUsd: 10 };
    const s = toState(c, change(c, x, 'judge.model', 1), '/plug');
    expect(s).toMatchObject({ plan: 'PLAN new', planPath: 'new.md', phase: 'implementation', round: 1, profile: 'balanced, changed', budgetStepUsd: 10, nextBudgetAskUsd: 10, agents: { judge: { model: 'fable' } } });
  });

  it('a resume keeps the saved debate as it is when nothing was changed', () => {
    const switched = { round: 2, from: 'sonnet' };
    const agents = { ...profiles.balanced, implementer: { model: 'opus', effort: 'high' } };
    const c = context({ saved: saved({ agents, switched }) });
    const x = firstChoice(c);
    expect(x.resume).toBe(true);
    expect(value(c, x, 'profile')).toBe('balanced');
    expect(toState(c, x, '/plug')).toMatchObject({ plan: 'SAVED PLAN', phase: 'review', round: 2, profile: 'balanced', agents, switched, budgetStepUsd: 30, nextBudgetAskUsd: 60 });
  });

  it('a resume takes a changed table and asks at the next step of a changed budget', () => {
    const c = context({ saved: saved() });
    const x = { ...change(c, firstChoice(c), 'profile', 1), budgetStepUsd: 20 };
    expect(toState(c, x, '/plug')).toMatchObject({ phase: 'review', profile: 'max', agents: profiles.max, budgetStepUsd: 20, nextBudgetAskUsd: 60 });
    expect(toState(c, { ...x, budgetStepUsd: 25 }, '/plug').nextBudgetAskUsd).toBe(50);
  });

  it('a stopped debate cannot be resumed and a done one is not the default', () => {
    const stopped = context({ saved: saved({ phase: 'stopped' }) });
    expect(firstChoice(stopped).resume).toBe(false);
    expect(value(stopped, firstChoice(stopped), 'debate')).toBeUndefined();
    const done = context({ saved: saved({ phase: 'done' }) });
    expect(firstChoice(done).resume).toBe(false);
    expect(change(done, firstChoice(done), 'debate', 1).resume).toBe(true);
  });
});

describe('text of the screens', () => {
  it('phases follow the state', () => {
    const marks = (s: State) => phases(s).map((p) => p.mark).join(' ');
    const s = newState('p', 'b');
    expect(marks(s)).toBe('now todo todo todo');
    s.rounds.push({ phase: 'implementation', round: 1, verify: { ok: true, output: '' } });
    expect(marks(s)).toBe('done now todo todo');
    // The next round starts with the implementer again.
    expect(marks({ ...s, round: 2 })).toBe('now todo todo todo');
    expect(marks({ ...s, phase: 'tools' })).toBe('done done done now');
    expect(marks({ ...s, phase: 'done' })).toBe('done done done done');
  });

  it('a finished call has one line', () => {
    expect(summary(review(finding('A'), finding('B', false)), 0)).toBe('2 findings, 1 blocking');
    expect(summary(review(), 0)).toBe('no findings');
    expect(summary({ ...review(finding('A')), questions: [question('q')] }, 0)).toBe('1 question');
    expect(summary(judgement(decision('A', 'upheld', true), decision('B', 'dismissed', false)), 0)).toBe('1 upheld, 1 dismissed');
    expect(summary(impl(), 9)).toBe('changed 9 files');
    expect(summary(undefined, 0)).toBe('done');
  });

  it('markdown becomes plain lines, without the escape codes an agent could put in', () => {
    const md = '## Title\n\n**Critic:** `a`\n\n| ID | Place |\n|---|---|\n| C-1 | a \\| b |\n\n```js\n| x |\n```\n_None._ \x1b]52;c;aGk=\x07\x1b[31mred\x1b[0m';
    expect(markdownLines(md)).toEqual([
      { text: 'Title', bold: true }, { text: '' }, { text: 'Critic: a' }, { text: '' }, { text: 'ID · Place', bold: true }, { text: 'C-1 · a | b', bold: false }, { text: '' }, { text: '  | x |' }, { text: '_None._ ]52;c;aGk=red' },
    ]);
  });

  it('config shows what the project set', () => {
    const { project } = context();
    write(project.root, '.claude/devloop.json', '{"debate":{"maxRounds":5}}');
    expect(configText(project)).toMatch(/Set by this project\n\ndebate\.maxRounds: 3\n\n## Defaults\n\nmainBranch: main/);
  });
});
