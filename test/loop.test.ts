import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { commitMessage, newState, progress, runDebate, statusLine, totalCost } from '../debate/loop.ts';
import { nextSteps, renderReport } from '../debate/report.ts';
import { renderStats } from '../debate/stats.ts';
import { Pause } from '../debate/types.ts';
import type { State } from '../debate/types.ts';
import { agentError, agentsOf, asking, decision, finding, impl, judgement, makeDeps, named, ok, review } from './harness.ts';
import type { Opts } from './harness.ts';

const PATHS = ['backend/src/Api/Endpoints/A.cs'];
const IMPL = 'implementer';
const CRITIC = 'critic';
const SEC = 'reviewer-security';
const ARCH = 'reviewer-arch';
const JUDGE = 'judge';

async function run(opts: Opts = {}, state: State = newState('PLAN', 'feat/x')) {
  const h = makeDeps(opts);
  const result = await runDebate(state, PATHS, h.deps);
  return { ...h, state: result };
}

const shown = (): State => ({ ...newState('PLAN', 'feat/x'), showCost: true });

// Critic that always has the same blocking findings.
const stubborn = (...ids: string[]) => () => ok(review(...ids.map((id) => finding(id, true))));

describe('limits and project from the config', () => {
  it('defaults to 3 rounds, a 30 $ budget step and no Project block', () => {
    const s = newState('p', 'b');
    expect(s).toMatchObject({ maxRounds: 3, budgetStepUsd: 30, nextBudgetAskUsd: 30, project: '' });
  });

  it('a 2-round limit asks after round 2 and names it in the status line', async () => {
    const r = await run({ agents: { [CRITIC]: stubborn('C-1') }, asks: ['s'] }, newState('PLAN', 'feat/x', { maxRounds: 2 }));
    expect(named(r.calls, CRITIC)).toHaveLength(2);
    expect(r.logs[0]).toContain('round 1 of at most 2');
  });

  it('a 10 $ budget step asks at 10', async () => {
    const r = await run({ agents: { [IMPL]: [ok(impl()), ok(impl(), 10)] }, asks: ['n'] }, { ...newState('PLAN', 'feat/x', { budgetStepUsd: 10 }), showCost: true });
    expect(r.questions[0].question).toContain('10.00');
  });

  it('the Project block goes with the plan into the first message of each session, not into later ones', async () => {
    const r = await run({}, newState('PLAN', 'feat/x', { project: 'PROJECT-FACTS' }));
    for (const agent of [IMPL, CRITIC, SEC, ARCH]) expect(named(r.calls, agent)[0].prompt).toContain('## Project\n\nPROJECT-FACTS');
    expect(named(r.calls, IMPL)[1].prompt).not.toContain('PROJECT-FACTS');
  });

  it('skills come from the skills config passed to runDebate', async () => {
    const h = makeDeps({ changed: ['api/x.ts'] });
    await runDebate(newState('PLAN', 'feat/x'), ['web/a.tsx'], h.deps, {
      base: { critic: ['devloop:security-privacy'], 'reviewer-arch': ['devloop:quality-ops'] },
      byPath: [{ pattern: '^web/', skills: ['frontend'] }, { pattern: '^api/', skills: ['backend'] }],
    });
    expect(h.skillCalls).toEqual([
      ['frontend', 'backend'], ['devloop:security-privacy', 'frontend', 'backend'], ['devloop:quality-ops'],
      ['frontend', 'backend'], // the tools fix is a new session
    ]);
  });
});

describe('happy path', () => {
  it('runs the agents in the documented order and ends in done', async () => {
    const r = await run({
      agents: {
        [SEC]: [ok(review(finding('S-1', false)))],
        [ARCH]: [ok(review(finding('A-1', false)))],
        [JUDGE]: [ok(judgement(decision('S-1', 'upheld', false), decision('A-1', 'dismissed', false)))],
      },
    });
    expect(agentsOf(r.calls)).toEqual([IMPL, IMPL, CRITIC, SEC, ARCH, IMPL, JUDGE, 'command', 'command', IMPL]);
    expect(r.events).toEqual([
      `call:${IMPL}`, `call:${IMPL}`, 'verify', `call:${CRITIC}`, `call:${SEC}`, `call:${ARCH}`,
      `call:${IMPL}`, 'verify', `call:${JUDGE}`, 'call:/code-review', 'call:/security-review', `call:${IMPL}`, 'verify',
    ]);
    expect(r.state.phase).toBe('done');
    expect(r.questions).toEqual([]);
    expect(r.saves.at(-1)!.phase).toBe('done');
  });

  it('review with zero findings skips implementer and judge and goes to the tools', async () => {
    const r = await run();
    expect(r.events).toEqual([
      `call:${IMPL}`, `call:${IMPL}`, 'verify', `call:${CRITIC}`, `call:${SEC}`, `call:${ARCH}`,
      'call:/code-review', 'call:/security-review', `call:${IMPL}`, 'verify',
    ]);
    expect(named(r.calls, JUDGE)).toHaveLength(0);
    expect(r.state.phase).toBe('done');
  });

  it('feeds /code-review and /security-review text to the tools implementer', async () => {
    const r = await run();
    const last = r.calls.at(-1)!;
    expect(last.key).toBe(IMPL);
    expect(last.prompt).toContain('CR-TEXT');
    expect(last.prompt).toContain('SR-TEXT');
    expect(named(r.calls, '/code-review')[0].schema).toBeUndefined();
  });
});

describe('round limit (max 3 rounds per phase)', () => {
  it("asks after round 3 and stops on 's' without a 4th implementer call", async () => {
    const r = await run({ agents: { [CRITIC]: stubborn('C-1') }, asks: ['s'] });
    expect(named(r.calls, IMPL)).toHaveLength(4); // preflight + 3 rounds
    expect(named(r.calls, CRITIC)).toHaveLength(3);
    expect(r.events.slice(-2)).toEqual([`call:${CRITIC}`, 'ask']);
    expect(r.questions).toHaveLength(1);
    expect(Object.keys(r.questions[0].choices)).toEqual(['r', 'd', 's']);
    expect(r.questions[0].question).toContain('C-1');
    expect(r.state.phase).toBe('stopped');
    expect(r.state.stopReason).toContain('C-1');
    expect(r.state.owner).toEqual([expect.objectContaining({ id: 'C-1', choice: 'stop', round: 3 })]);
    expect(named(r.calls, SEC)).toHaveLength(0);
  });

  it("'d' dismisses the finding: review starts and the id is never passed again", async () => {
    const r = await run({ agents: { [CRITIC]: stubborn('C-1') }, asks: ['d'] });
    expect(r.state.owner).toEqual([expect.objectContaining({ id: 'C-1', choice: 'dismiss' })]);
    expect(r.state.phase).toBe('done');
    expect(named(r.calls, CRITIC)).toHaveLength(3);
    const after = r.calls.filter((c) => c.asks >= 1);
    expect(after.length).toBeGreaterThan(0);
    for (const c of after) expect(c.prompt).not.toContain('C-1');
    expect(r.calls.some((c) => c.key === SEC)).toBe(true);
  });

  it("'r' gives exactly one more round, then asks again", async () => {
    const r = await run({ agents: { [CRITIC]: stubborn('C-1') }, asks: ['r', 's'] });
    expect(named(r.calls, IMPL)).toHaveLength(5);
    expect(named(r.calls, CRITIC)).toHaveLength(4);
    expect(r.questions).toHaveLength(2);
    expect(r.events.slice(-2)).toEqual([`call:${CRITIC}`, 'ask']);
    expect(r.state.round).toBe(4);
    expect(r.state.phase).toBe('stopped');
    expect(r.state.owner.map((o) => o.choice)).toEqual(['round', 'stop']);
  });

  it('decides per finding: a dismissed one is filtered out of later prompts, a retried one stays', async () => {
    const r = await run({ agents: { [CRITIC]: stubborn('C-1', 'C-2') }, asks: ['d', 'r', 's'] });
    expect(r.questions).toHaveLength(3);
    expect(r.questions[0].question).toContain('C-1');
    expect(r.questions[1].question).toContain('C-2');
    // third question is round 4 and is only about C-2
    expect(r.questions[2].question).toContain('C-2');
    expect(r.questions[2].question).not.toContain('C-1');
    const fourth = named(r.calls, IMPL)[4];
    expect(fourth.prompt).toContain('"C-2"');
    expect(fourth.prompt).not.toContain('"C-1"');
  });

  it('review phase has the same limit: judge upholding a blocker for 3 rounds goes to the owner', async () => {
    const r = await run({
      agents: {
        [SEC]: () => ok(review(finding('S-1'))),
        [JUDGE]: () => ok(judgement(decision('S-1', 'upheld', true))),
      },
      asks: ['s'],
    });
    expect(named(r.calls, JUDGE)).toHaveLength(3);
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].question).toContain('reason S-1');
    expect(r.state.phase).toBe('stopped');
    expect(r.state.owner[0]).toMatchObject({ phase: 'review', round: 3, id: 'S-1', choice: 'stop' });
    expect(named(r.calls, '/code-review')).toHaveLength(0);
  });
});

describe('review rounds and sessions', () => {
  async function twoReviewRounds() {
    return run({
      agents: {
        [SEC]: [ok(review(finding('S-1'))), ok(review(finding('S-1')))],
        [ARCH]: [ok(review(finding('A-1'))), ok(review(finding('A-1')))],
        [JUDGE]: [
          ok(judgement(decision('S-1', 'upheld', true), decision('A-1', 'upheld', false))),
          ok(judgement(decision('S-1', 'dismissed', false), decision('A-1', 'upheld', false))),
        ],
      },
    });
  }

  it('calls both reviewers before the judge in every round', async () => {
    const r = await twoReviewRounds();
    expect(agentsOf(r.calls)).toHaveLength(14);
    const keys = r.calls.map((c) => c.key);
    expect(keys.slice(0, 6)).toEqual([IMPL, IMPL, CRITIC, SEC, ARCH, IMPL]);
    expect(keys[6]).toBe(JUDGE);
    expect(keys.slice(7, 9).sort()).toEqual([ARCH, SEC]);
    expect(keys.slice(9)).toEqual([IMPL, JUDGE, '/code-review', '/security-review', IMPL]);
    expect(r.state.phase).toBe('done');
  });

  it('gives the judge a fresh session key per round', async () => {
    const r = await twoReviewRounds();
    const judges = named(r.calls, JUDGE);
    expect(judges).toHaveLength(2);
    expect(judges[0].sessionId).not.toBe(judges[1].sessionId);
    expect(judges.map((j) => j.resume)).toEqual([false, false]);
    expect(Object.keys(r.state.sessions)).toEqual(expect.arrayContaining(['judge-review-1', 'judge-review-2']));
    expect(r.state.sessions['judge-review-1'].id).toBe(judges[0].sessionId);
    expect(r.state.sessions['judge-review-2'].id).toBe(judges[1].sessionId);
    // A fresh session needs the plan every time.
    for (const j of judges) expect(j.prompt).toContain('PLAN');
  });

  it('every agent starts a new session each round; only the questions before the code share one with the work', async () => {
    const r = await twoReviewRounds();
    const impls = named(r.calls, IMPL);
    expect(impls).toHaveLength(5);
    expect(new Set(impls.map((c) => c.sessionId)).size).toBe(4);
    expect(impls.map((c) => c.resume)).toEqual([false, true, false, false, false]);
    const sec = named(r.calls, SEC);
    expect(sec.map((c) => c.resume)).toEqual([false, false]);
    expect(sec[1].sessionId).not.toBe(sec[0].sessionId);
  });
});

describe('verify gates the review', () => {
  it("red verify in rounds 1-3 with a clean critic: dispute about verify, no reviewer called ('s')", async () => {
    const r = await run({ verify: [false], asks: ['s'] });
    expect(named(r.calls, IMPL)).toHaveLength(4);
    expect(named(r.calls, CRITIC)).toHaveLength(3);
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].question).toMatch(/verify/);
    expect(Object.keys(r.questions[0].choices)).toEqual(['r', 's']);
    expect(r.state.phase).toBe('stopped');
    expect(r.state.owner[0]).toMatchObject({ id: 'verify', choice: 'stop' });
    expect(named(r.calls, SEC)).toHaveLength(0);
    expect(named(r.calls, ARCH)).toHaveLength(0);
  });

  it("'r' on a red verify gives one more round and still no reviewer", async () => {
    const r = await run({ verify: [false], asks: ['r', 's'] });
    expect(named(r.calls, IMPL)).toHaveLength(5);
    expect(r.questions).toHaveLength(2);
    expect(named(r.calls, SEC)).toHaveLength(0);
  });

  it('verify green in round 2: the fix prompt carries the red output and review starts only afterwards', async () => {
    const r = await run({ verify: [false, true] });
    const impls = named(r.calls, IMPL);
    expect(impls[2].prompt).toContain('Verify: RED');
    expect(impls[2].prompt).toContain('RED-OUT');
    const secAt = r.events.indexOf(`call:${SEC}`);
    const verifiesBefore = r.events.slice(0, secAt).filter((e) => e === 'verify').length;
    expect(verifiesBefore).toBe(2);
    expect(r.state.phase).toBe('done');
  });
});

describe('tools phase', () => {
  it("red verify after the tools fix goes to the owner; 's' stops", async () => {
    const r = await run({ verify: [true, false], asks: ['s'] });
    expect(r.questions).toHaveLength(1);
    expect(Object.keys(r.questions[0].choices)).toEqual(['r', 's']);
    expect(r.state.phase).toBe('stopped');
    expect(r.state.owner[0]).toMatchObject({ phase: 'tools', id: 'verify', choice: 'stop' });
  });

  it("'r' runs one fix-verify round without repeating the two commands", async () => {
    const r = await run({ verify: [true, false, true], asks: ['r'] });
    expect(r.state.phase).toBe('done');
    expect(named(r.calls, '/code-review')).toHaveLength(1);
    expect(named(r.calls, '/security-review')).toHaveLength(1);
    const impls = named(r.calls, IMPL);
    expect(impls).toHaveLength(4);
    expect(impls[3].prompt).toContain('RED-OUT');
    expect(impls[3].prompt).not.toContain('CR-TEXT');
  });
});

describe('agent errors', () => {
  it("critic error: asks r/s, 'r' retries the same call with the same session", async () => {
    const r = await run({ agents: { [CRITIC]: [agentError('no json'), ok(review())] }, asks: ['r'] });
    expect(r.questions).toHaveLength(1);
    expect(Object.keys(r.questions[0].choices)).toEqual(['r', 's']);
    expect(r.questions[0].question).toContain('no json');
    const critics = named(r.calls, CRITIC);
    expect(critics).toHaveLength(2);
    expect(critics[1].sessionId).toBe(critics[0].sessionId);
    expect(critics[1].prompt).toBe(critics[0].prompt);
    expect(critics[1].resume).toBe(false);
    expect(r.events.indexOf(`call:${SEC}`)).toBeGreaterThan(r.events.lastIndexOf(`call:${CRITIC}`));
    expect(r.state.phase).toBe('done');
  });

  it("critic error then 's': stopped, an error never becomes an empty findings list", async () => {
    const r = await run({ agents: { [CRITIC]: [agentError('no json')] }, asks: ['s'] });
    expect(r.state.phase).toBe('stopped');
    expect(r.state.stopReason).toContain(CRITIC);
    expect(named(r.calls, CRITIC)).toHaveLength(1);
    expect(named(r.calls, SEC)).toHaveLength(0);
    expect(named(r.calls, ARCH)).toHaveLength(0);
    expect(r.state.phase).not.toBe('review');
    expect(r.state.rounds[0].critic).toBeUndefined();
  });

  it('implementer error retries with the same session id', async () => {
    const r = await run({ agents: { [IMPL]: [agentError('boom'), ok(impl()), ok(impl()), ok(impl())] }, asks: ['r'] });
    const impls = named(r.calls, IMPL);
    expect(impls[1].sessionId).toBe(impls[0].sessionId);
    expect(r.state.phase).toBe('done');
  });

  it('reviewer error in review stops without implementer or judge', async () => {
    const r = await run({ agents: { [SEC]: [agentError('boom')], [ARCH]: [ok(review(finding('A-1')))] }, asks: ['s'] });
    expect(r.state.phase).toBe('stopped');
    expect(named(r.calls, JUDGE)).toHaveLength(0);
    expect(named(r.calls, IMPL)).toHaveLength(2);
  });

  it('sessionStarted = true makes the retry use resume', async () => {
    const r = await run({ agents: { [CRITIC]: [agentError('late', { started: true, cost: 2 }), ok(review())] }, asks: ['r'] });
    const critics = named(r.calls, CRITIC);
    expect(critics.map((c) => c.resume)).toEqual([false, true]);
    expect(r.state.sessions['critic-implementation-1'].started).toBe(true);
  });

  it('keeps the cost the failed call already spent', async () => {
    const r = await run({ agents: { [IMPL]: [ok(impl(), 1), ok(impl(), 1)], [CRITIC]: [agentError('late', { started: true, cost: 4 })] }, asks: ['s'] });
    expect(totalCost(r.state)).toBe(5);
  });

  it('rethrows anything that is not an AgentError', async () => {
    await expect(run({ agents: { [CRITIC]: [new Error('boom')] } })).rejects.toThrow('boom');
  });
});

describe('budget', () => {
  it('counts the latest cumulative total per session, not the sum of all replies', async () => {
    const r = await run({
      agents: {
        [IMPL]: [ok(impl(), 6), ok(impl(), 12), ok(impl(), 4), ok(impl(), 2)],
        [CRITIC]: [ok(review(finding('C-1')), 3), ok(review(), 5)],
      },
    });
    expect(r.questions).toEqual([]);
    expect(r.state.sessions['implementer-implementation-1'].costUsd).toBe(12); // questions and work share the session
    expect(r.state.sessions['critic-implementation-2'].costUsd).toBe(5);
    expect(totalCost(r.state)).toBe(26); // the sum of all replies would be 32
    expect(r.state.phase).toBe('done');
  });

  it('totalCost sums the latest per session', () => {
    const s = newState('p', 'b');
    s.sessions = {
      a: { id: '1', started: true, costUsd: 4, skills: [] },
      b: { id: '2', started: true, costUsd: 1.5, skills: [] },
    };
    expect(totalCost(s)).toBe(5.5);
    expect(totalCost(newState('p', 'b'))).toBe(0);
  });

  it("asks before the next call once the total reaches 30; 'n' stops before that call", async () => {
    const r = await run({ agents: { [IMPL]: [ok(impl()), ok(impl(), 30)] }, asks: ['n'] }, shown());
    expect(r.events).toEqual([`call:${IMPL}`, `call:${IMPL}`, 'verify', 'ask']);
    expect(r.questions[0].question).toContain('30.00');
    expect(Object.keys(r.questions[0].choices)).toEqual(['y', 'n']);
    expect(r.state.phase).toBe('stopped');
    expect(r.state.stopReason).toContain('30.00');
    expect(r.state.owner[0]).toMatchObject({ id: 'budget', choice: 'stop' });
    expect(named(r.calls, CRITIC)).toHaveLength(0);
  });

  it("'y' continues; the next question comes only at 60", async () => {
    const r = await run({
      agents: {
        [IMPL]: [ok(impl()), ok(impl(), 30), ok(impl(), 10), ok(impl(), 0)],
        [CRITIC]: [ok(review(finding('C-1')), 20), ok(review(), 5)],
      },
      asks: ['y', 'y'],
    }, shown());
    expect(r.state.phase).toBe('done');
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0].question).toContain('30.00');
    expect(r.questions[1].question).toContain('60.00');
    // first ask before critic round 1, second before critic round 2 (implementer 30 + 10, critic 20 = 60)
    const critics = r.events.map((e, i) => [e, i] as const).filter(([e]) => e === `call:${CRITIC}`).map(([, i]) => i);
    const asks = r.events.map((e, i) => [e, i] as const).filter(([e]) => e === 'ask').map(([, i]) => i);
    expect(asks[0]).toBe(critics[0] - 1);
    expect(asks[1]).toBe(critics[1] - 1);
    expect(r.state.nextBudgetAskUsd).toBe(90);
    expect(r.state.owner.filter((o) => o.id === 'budget').map((o) => o.choice)).toEqual(['continue', 'continue']);
  });

  it('asks once when both reviewers start right after the limit was crossed', async () => {
    const r = await run({
      agents: { [IMPL]: [ok(impl(), 1), ok(impl(), 1), ok(impl(), 1)], [CRITIC]: [ok(review(), 29)] },
      asks: ['y', 'y', 'y'],
    }, shown());
    expect(r.questions).toHaveLength(1);
  });

  it('with the cost hidden, the default, it never asks or shows the cost, and turning it on later does not ask about the past', async () => {
    const r = await run({ agents: { [IMPL]: [ok(impl()), ok(impl(), 70), ok(impl())] } });
    expect(r.state.phase).toBe('done');
    expect(r.questions).toEqual([]);
    expect(r.state.nextBudgetAskUsd).toBe(90);
    expect([...r.logs, renderReport(r.state)].join()).not.toMatch(/\$\d|estimated cost/i);
    const report = renderReport({ ...r.state, showCost: true });
    expect(report).toContain('estimated cost: $70.00');
    expect(report).toContain('Estimated cost by the end of the round: $70.00');
  });
});

describe('resume from a saved state', () => {
  it('does not repeat finished steps: only the critic is called first', async () => {
    const state = newState('PLAN', 'feat/x');
    state.sessions['implementer-implementation-1'] = { id: 'saved-impl', started: true, costUsd: 3, skills: [] };
    state.rounds.push({ phase: 'implementation', round: 1, implementer: impl(), verify: { ok: true, output: 'GREEN-OUT' } });
    const r = await run({}, state);
    expect(r.calls[0].key).toBe(CRITIC);
    expect(r.events[0]).toBe(`call:${CRITIC}`);
    expect(named(r.calls, IMPL)).toHaveLength(1); // only the tools-phase fix
    expect(named(r.calls, IMPL)[0].prompt).toContain('PLAN');
    expect(r.events.filter((e) => e === 'verify')).toHaveLength(1);
    expect(r.state.phase).toBe('done');
  });

  it('a stopped state does nothing', async () => {
    const state = newState('PLAN', 'feat/x');
    state.phase = 'stopped';
    const r = await run({}, state);
    expect(r.calls).toEqual([]);
    expect(r.state.phase).toBe('stopped');
  });

  it('a session cut off before its first answer starts again under a new id, with its skills', async () => {
    const state = newState('PLAN', 'feat/x');
    Object.assign(state, { phase: 'review' });
    state.rounds.push({ phase: 'implementation', round: 1, implementer: impl(), verify: { ok: true, output: '' }, critic: review() }, { phase: 'review', round: 1, security: review() });
    // Saved by the other reviewer while this one was still running.
    state.sessions[`${ARCH}-review-1`] = { id: 'known-to-the-cli', started: false, costUsd: 0, skills: ['devloop:quality-ops', 'devloop:code-quality'] };
    const r = await run({}, state);
    const [arch] = named(r.calls, ARCH);
    expect(arch).toMatchObject({ resume: false, sessionId: expect.stringMatching(/^id-/) });
    expect(arch.prompt).toContain('<skill devloop:quality-ops>');
    expect(named(r.calls, SEC)).toEqual([]);
  });
});

describe('pause', () => {
  async function paused(when: (events: string[]) => boolean) {
    const h = makeDeps();
    const state = newState('PLAN', 'feat/x');
    const error = await runDebate(state, PATHS, { ...h.deps, paused: () => when(h.events) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Pause);
    return { ...h, state: h.saves.at(-1)! };
  }

  it('stops before the next step with the finished one saved', async () => {
    const r = await paused((events) => events.includes('verify'));
    expect(r.events).toEqual([`call:${IMPL}`, `call:${IMPL}`, 'verify']);
    expect(r.state.rounds[0].verify).toBeDefined();
    const next = await run({}, r.state);
    expect(next.calls[0].key).toBe(CRITIC);
    expect(next.state.phase).toBe('done');
  });

  it('waits for both parallel reviewers', async () => {
    const r = await paused((events) => events.includes(`call:${SEC}`));
    expect(r.events).toContain(`call:${ARCH}`);
    expect(r.state.rounds.at(-1)).toMatchObject({ phase: 'review', security: {}, arch: {} });
  });
});

describe('agent questions', () => {
  const OWNER = '## Owner decisions';

  it('implementer asks before any code; the answer goes back to its session before the implement call', async () => {
    const r = await run({ agents: { [IMPL]: [ok(asking(impl(), 'Q1')), ok(impl()), ok(impl()), ok(impl())] }, replies: ['A: option a'] });
    expect(r.events.slice(0, 5)).toEqual([`call:${IMPL}`, `answer:${IMPL}`, `call:${IMPL}`, `call:${IMPL}`, 'verify']);
    const impls = named(r.calls, IMPL);
    expect(impls[0].prompt).toContain('PLAN');
    expect(impls[0].prompt).toContain('Write no code');
    expect(impls[1]).toMatchObject({ sessionId: impls[0].sessionId, resume: true });
    expect(impls[1].prompt).toContain('A: option a');
    expect(impls[2].prompt).not.toContain('PLAN');
    expect(impls[2].prompt).not.toContain(OWNER); // already seen
    expect(r.state.answers).toEqual([{ phase: 'implementation', round: 1, agent: IMPL, question: 'Q1', answer: 'A: option a' }]);
    expect(r.state.phase).toBe('done');
  });

  it('a read-only agent question holds the round until every question is answered', async () => {
    const r = await run({ agents: { [CRITIC]: [ok(asking(review(), 'Q1', 'Q2')), ok(review())] }, replies: ['A: option a', 'mine'] });
    const at = r.events.indexOf(`call:${CRITIC}`);
    expect(r.events.slice(at, at + 5)).toEqual([`call:${CRITIC}`, `answer:${CRITIC}`, `answer:${CRITIC}`, `call:${CRITIC}`, `call:${SEC}`]);
    expect(r.agentQuestions.map((q) => q.question)).toEqual(['Q1', 'Q2']);
    // Each question knows its place in the agent's batch.
    expect(r.agentQuestions.map((q) => `${q.n}/${q.total}`)).toEqual(['1/2', '2/2']);
    const critics = named(r.calls, CRITIC);
    expect(critics[1]).toMatchObject({ sessionId: critics[0].sessionId, resume: true });
    expect(critics[1].prompt).toContain('"answer": "mine"');
    expect(r.state.phase).toBe('done');
  });

  it('every new session gets the answers; the slash commands never do', async () => {
    const r = await run({
      agents: {
        [CRITIC]: [ok(asking(review(), 'Q1')), ok(review())],
        [SEC]: [ok(review(finding('S-1', false)))],
        [JUDGE]: [ok(judgement(decision('S-1', 'dismissed', false)))],
      },
      replies: ['B: option b'],
    });
    for (const key of [SEC, ARCH, JUDGE]) expect(named(r.calls, key)[0].prompt).toContain(OWNER);
    // The review fix and the tools fix; the two calls before the question have nothing to get.
    expect(named(r.calls, IMPL).map((c) => c.prompt.includes(OWNER))).toEqual([false, false, true, true]);
    for (const c of r.calls.filter((x) => x.key.startsWith('/'))) expect(c.prompt).not.toContain(OWNER);
  });

  it('the judge asks in its own round session instead of deciding', async () => {
    const r = await run({
      agents: {
        [SEC]: [ok(review(finding('S-1')))],
        [JUDGE]: [ok(asking(judgement(), 'Q1')), ok(judgement(decision('S-1', 'dismissed', false)))],
      },
      replies: ['A: option a'],
    });
    const judges = named(r.calls, JUDGE);
    expect(judges).toHaveLength(2);
    expect(judges[1]).toMatchObject({ sessionId: judges[0].sessionId, resume: true });
    expect(r.state.phase).toBe('done');
  });

  it("'s' on a question stops the debate before anything else runs", async () => {
    const r = await run({ agents: { [SEC]: [ok(asking(review(), 'Q1'))] }, replies: [null] });
    expect(r.state.phase).toBe('stopped');
    expect(r.state.stopReason).toContain(SEC);
    expect(named(r.calls, SEC)).toHaveLength(1);
    expect(named(r.calls, JUDGE)).toHaveLength(0);
    expect(r.state.answers).toEqual([]);
  });

  it('the report lists every question with its answer', () => {
    const s = newState('p', 'b');
    s.answers.push({ phase: 'review', round: 2, agent: JUDGE, question: 'Q|1', answer: 'B: option b' });
    expect(renderReport(s)).toContain('| Review | 2 | judge | Q\\|1 | B: option b |');
    expect(renderReport(newState('p', 'b'))).toContain('_The agents had no questions._');
  });
});

describe('status line', () => {
  const percents = (logs: string[]) => logs.map((l) => Number(/^\[(\d+)%\]/.exec(l)![1]));

  it('a fresh debate is at 0 % with the nine steps of a clean run ahead', () => {
    expect(progress(newState('p', 'b'))).toEqual({ done: 0, remaining: 9, percent: 0 });
    expect(statusLine(newState('p', 'b'), 'implementer')).toBe('[0%] Implementation, round 1 of at most 3: implementer · step 1, at least 8 left');
  });

  it('a clean run logs every step, never goes back and ends at 100 %', async () => {
    const r = await run();
    expect(r.logs).toHaveLength(9);
    const p = percents(r.logs);
    expect(p).toEqual([...p].sort((a, b) => a - b));
    expect(r.logs[3]).toContain('Review, round 1 of at most 3: security');
    expect(r.logs.at(-1)).toContain('/code-review and /security-review, round 1: verify · step 9, at least 0 left');
    expect(progress(r.state)).toEqual({ done: 9, remaining: 0, percent: 100 });
  });

  it('review findings add the fix, verify and judge; a dismissed finding does not', () => {
    const s = newState('p', 'b');
    s.phase = 'review';
    s.rounds.push({ phase: 'review', round: 1, security: review(finding('S-1')), arch: review() });
    expect(progress(s).remaining).toBe(3 + 4);
    s.owner.push({ phase: 'review', round: 1, id: 'S-1', choice: 'dismiss', note: '' });
    expect(progress(s).remaining).toBe(4);
  });

  it('names an extra round and the tools rounds without a limit', () => {
    const s = newState('p', 'b');
    s.round = 4;
    expect(statusLine(s, 'critic')).toContain('Implementation, round 4, extra: critic');
    s.phase = 'tools';
    s.round = 2;
    expect(statusLine(s, 'verify')).toContain('/code-review and /security-review, round 2: verify');
  });

  it('counts the cost spent so far', async () => {
    const r = await run({ agents: { [IMPL]: [ok(impl(), 2), ok(impl(), 3), ok(impl(), 3)] } }, shown());
    expect(r.logs[1]).toMatch(/· \$3\.00$/); // verify, after the implementer
  });
});

describe('next step after a done debate', () => {
  const done = () => ({ ...newState('PLAN', 'chore/debate-next-step'), phase: 'done' as const });
  const msg = (message: string) => ok({ message, questions: [] });

  it('a new implementer session proposes the subject from the handoff, checked like the commit-msg hook', async () => {
    const s = done();
    s.rounds.push({ phase: 'implementation', round: 1, implementer: { ...impl(), summary: 'WHAT-WAS-DONE' } });
    const h = makeDeps({ changed: ['src/a.ts'], agents: { [IMPL]: [msg('chore(debate): print the next step')] } });
    expect(await commitMessage(s, h.deps)).toEqual({ message: 'chore(debate): print the next step', error: null });
    expect(named(h.calls, IMPL)[0].resume).toBe(false);
    for (const text of ['PLAN', 'WHAT-WAS-DONE', '`src/a.ts`']) expect(named(h.calls, IMPL)[0].prompt).toContain(text);
    expect(named(h.calls, IMPL)[0].prompt).toContain('Conventional Commits');
    // The implementer may not run `git branch`, so the task names the branch.
    expect(named(h.calls, IMPL)[0].prompt).toContain('`chore/debate-next-step`');
    expect(h.saves.length).toBe(1);
  });

  it('a bad subject is retried once with the error, then returned with it', async () => {
    const h = makeDeps({ agents: { [IMPL]: [msg('Added next step'), msg('still bad')] } });
    expect(await commitMessage(done(), h.deps)).toEqual({ message: 'still bad', error: expect.stringContaining('type(scope): description') });
    expect(named(h.calls, IMPL)).toHaveLength(2);
    expect(named(h.calls, IMPL)[1].prompt).toContain('"Added next step"');
  });

  it("uses the project's commit types in the task and in the check", async () => {
    const h = makeDeps({ agents: { [IMPL]: [msg('add(debate): x')] } });
    expect((await commitMessage(done(), h.deps, { ...DEFAULTS.git, commitTypes: ['add', 'drop'] })).error).toBeNull();
    expect(named(h.calls, IMPL)[0].prompt).toContain('a type from: add, drop');
  });

  it('without commit types it follows the project and accepts its form', async () => {
    const h = makeDeps({ agents: { [IMPL]: [msg('Show <1m for short workouts')] } });
    expect((await commitMessage(done(), h.deps, { ...DEFAULTS.git, commitTypes: [] })).error).toBeNull();
    expect(named(h.calls, IMPL)[0].prompt).toContain('the form that the project rules and `git log` use');
    expect(named(h.calls, IMPL)[0].prompt).not.toContain('Conventional Commits');
  });

  it('prints the commit command; with owner answers the decisions come first, rules and plan included', () => {
    const s = done();
    expect(nextSteps(s, 'docs/plans/x.md', [], { message: "chore(debate): don't skip", error: null })).toBe(
      "Next step:\n  git add -A && git commit -m 'chore(debate): don'\\''t skip'",
    );
    s.answers.push({ phase: 'implementation', round: 1, agent: IMPL, question: 'Q', answer: 'A' });
    const text = nextSteps(s, 'docs/plans/x.md', ['docs/RULES.md'], { message: 'bad', error: 'wrong form' });
    expect(text).toMatch(/^Decisions: you answered 1 agent question.*docs\/RULES\.md.*docs\/plans\/x\.md\./s);
    expect(text).toContain('does not pass the check (wrong form)');
    expect(text).toContain('Next step, after the decisions are written down:');
    expect(nextSteps(s, 'p.md', [], { message: 'm', error: null })).toContain('CLAUDE.md');
  });
});

describe('handoff to a new session', () => {
  it('the next implementer round gets the plan, project, earlier work, open findings, a red verify and the changed files', async () => {
    const first = { ...impl('C-0'), summary: 'FIRST-ROUND' };
    const r = await run(
      { agents: { [IMPL]: [ok(impl()), ok(first), ok(impl()), ok(impl())], [CRITIC]: [ok(review(finding('C-1'))), ok(review())] }, verify: [false, true], changed: ['src/a.ts'] },
      newState('PLAN', 'feat/x', { project: 'PROJECT-FACTS' }),
    );
    const { prompt, resume } = named(r.calls, IMPL)[2];
    expect(resume).toBe(false);
    for (const text of ['PLAN', 'PROJECT-FACTS', '<skill devloop:code-quality>', 'FIRST-ROUND', '"C-0"', '"C-1"', 'RED-OUT', '- `src/a.ts`']) expect(prompt).toContain(text);
    expect(named(r.calls, IMPL)[3].prompt).not.toContain('RED-OUT'); // green since then
  });

  it('a red verify after a review fix reaches the next fix', async () => {
    const r = await run({
      agents: { [SEC]: () => ok(review(finding('S-1'))), [JUDGE]: [ok(judgement(decision('S-1', 'upheld', true))), ok(judgement(decision('S-1', 'dismissed', false)))] },
      verify: [true, false, true],
    });
    expect(named(r.calls, IMPL)[2].prompt).not.toContain('RED-OUT');
    expect(named(r.calls, IMPL)[3].prompt).toContain('RED-OUT');
  });

  it('the critic gets its open findings, and the closed ones so it does not reuse their ids', async () => {
    const r = await run({ agents: { [CRITIC]: [ok(review(finding('C-1'), finding('C-2'))), ok(review(finding('C-2'))), ok(review())] } });
    const [, second, third] = named(r.calls, CRITIC).map((c) => c.prompt);
    for (const text of ['PLAN', '"C-1"', '"C-2"', '<skill devloop:security-privacy>']) expect(second).toContain(text);
    expect(second).not.toContain('## Closed findings');
    const [open, closed] = third.split('## Closed findings');
    expect(open).toContain('"C-2"');
    expect(open).not.toContain('"C-1"');
    expect(closed).toContain('"C-1"');
    expect(closed).toContain('fixed or withdrawn');
  });

  it('closed findings say who dismissed them: the owner or the judge', async () => {
    const critic = await run({ agents: { [CRITIC]: stubborn('C-1', 'C-2') }, asks: ['d', 'r', 's'] });
    expect(named(critic.calls, CRITIC)[3].prompt).toMatch(/"C-1",\s+"description": "desc C-1",\s+"closed": "dismissed by the owner"/);

    const r = await run({
      agents: {
        [SEC]: [ok(review(finding('S-1'), finding('S-2'))), ok(review(finding('S-2'))), ok(review())],
        [JUDGE]: () => ok(judgement(decision('S-1', 'dismissed', false), decision('S-2', 'upheld', true))),
      },
    });
    expect(named(r.calls, SEC)[2].prompt).toContain('dismissed by the judge: reason S-1');
  });
});

describe('profile and the switch to Opus', () => {
  const start = (name: 'economy' | 'balanced' | 'max') => newState('PLAN', 'feat/x', { profile: name, agents: DEFAULTS.debate.profiles[name] });

  it('every call carries the model and effort of its agent', async () => {
    const r = await run({}, start('balanced'));
    expect(named(r.calls, IMPL)[0]).toMatchObject({ model: 'sonnet', effort: 'high' });
    expect(named(r.calls, SEC)[0]).toMatchObject({ model: 'opus', effort: 'xhigh' });
    expect(named(r.calls, '/security-review')[0]).toMatchObject({ name: '/security-review', model: 'opus', effort: 'high' });
  });

  it('blocking findings after the second critic round switch the implementer until the end, and the report says so', async () => {
    const r = await run({ agents: { [CRITIC]: [ok(review(finding('C-1'))), ok(review(finding('C-1'))), ok(review())] } }, start('balanced'));
    // preflight, rounds 1 to 3, tools fix
    expect(named(r.calls, IMPL).map((c) => c.model)).toEqual(['sonnet', 'sonnet', 'sonnet', 'opus', 'opus']);
    expect(named(r.calls, IMPL)[3].effort).toBe('high');
    expect(r.state.switched).toEqual({ round: 2, from: 'sonnet' });
    expect(r.logs.some((l) => l.includes('switches from sonnet to opus'))).toBe(true);
    expect(renderReport(r.state)).toContain('switched from sonnet to opus after critic round 2');
    expect(DEFAULTS.debate.profiles.balanced.implementer.model).toBe('sonnet');
  });

  it('a red verify after round 2 counts as stuck; one bad round, a finding that does not block and an Opus implementer do not', async () => {
    expect((await run({ verify: [false, false, true] }, start('economy'))).state.switched).toEqual({ round: 2, from: 'sonnet' });
    expect((await run({ agents: { [CRITIC]: [ok(review(finding('C-1'))), ok(review(finding('C-2', false)))] } }, start('balanced'))).state.switched).toBeUndefined();
    expect((await run({ agents: { [CRITIC]: stubborn('C-1') }, asks: ['s'] }, start('max'))).state.switched).toBeUndefined();
  });
});

describe('usage limits', () => {
  const HOUR = 3_600_000;
  const at = (percent: number, rejected = false, resetsAt = Date.now() + HOUR) => ({ percent, rejected, resetsAt });

  it('waits for the reset before a call from 90 % of the 5-hour limit, not below', async () => {
    let fiveHour = at(90);
    const r = await run({
      limits: () => ({ fiveHour }),
      agents: { [IMPL]: (i) => (i === 0 ? ((fiveHour = at(89)), ok(impl())) : ok(impl())) },
    });
    expect(r.waits).toHaveLength(1);
    expect(r.events[0]).toBe('wait');
    expect(r.waits[0].at).toBeGreaterThan(Date.now() + HOUR - 5000);
    expect(r.waits[0].why).toContain('90%');
    expect(r.state.phase).toBe('done');
    expect(r.logs.at(-1)).toContain('5h limit 89%');
  });

  it('a limit in the middle of a call waits and continues the same session, without asking and without losing the cost', async () => {
    let fiveHour = at(50);
    const r = await run({
      limits: () => ({ fiveHour }),
      agents: {
        [CRITIC]: (i) => {
          if (i === 0) {
            fiveHour = at(100, true);
            return agentError("You've hit your 5-hour limit", { started: true, cost: 2, limit: true });
          }
          fiveHour = at(1);
          return ok(review(), 3);
        },
      },
    });
    // The two implementer calls are not repeated.
    expect(r.events.slice(0, 6)).toEqual([`call:${IMPL}`, `call:${IMPL}`, 'verify', `call:${CRITIC}`, 'wait', `call:${CRITIC}`]);
    const [first, second] = named(r.calls, CRITIC);
    expect(second).toMatchObject({ sessionId: first.sessionId, resume: true });
    expect(second.prompt).toContain('Continue the task from where you stopped');
    expect(second.prompt).not.toContain('PLAN');
    expect(r.questions).toEqual([]);
    expect(r.state.sessions['critic-implementation-1'].costUsd).toBe(3);
    expect(r.state.phase).toBe('done');
  });

  it('a session the limit kept from starting gets the whole prompt again', async () => {
    const r = await run({ agents: { [CRITIC]: [agentError("You've hit your 5-hour limit", { limit: true }), ok(review())] } });
    const [first, second] = named(r.calls, CRITIC);
    expect(second).toMatchObject({ prompt: first.prompt, resume: false });
    // No known reset: tries again after a while.
    expect(r.waits).toHaveLength(1);
    expect(r.waits[0].why).toContain('reset time is unknown');
  });

  it('a slash command keeps its name after a limit, so --security-effort still applies', async () => {
    const r = await run({ agents: { '/security-review': [agentError("You've hit your 5-hour limit", { started: true, limit: true }), ok(undefined, 0, 'SR')] } });
    const [first, second] = named(r.calls, '/security-review');
    expect(first.prompt).toBe('/security-review');
    expect(second.prompt).toContain('Continue the task');
  });

  it('the weekly limit leaves the debate resumable at the same step', async () => {
    let weekly = at(50);
    const h = makeDeps({
      limits: () => ({ weekly }),
      agents: { [CRITIC]: () => ((weekly = at(100, true, new Date(2027, 0, 3, 9, 5).getTime())), agentError("You've hit your weekly limit", { started: true, cost: 1, limit: true })) },
    });
    const state = newState('PLAN', 'feat/x');
    await expect(runDebate(state, PATHS, h.deps)).rejects.toThrow('it resets 2027-01-03 09:05');
    const saved = h.saves.at(-1)!;
    expect(saved).toMatchObject({ phase: 'implementation', round: 1 });
    expect(saved.stopReason).toBeUndefined();
    const again = await run({}, saved);
    expect(again.calls[0]).toMatchObject({ key: CRITIC, resume: true });
    expect(again.state.phase).toBe('done');
  });

  it('a weekly limit without a known date leaves too, with the text of the error', async () => {
    const h = makeDeps({ agents: { [CRITIC]: [agentError("You've hit your weekly limit", { limit: true })] } });
    await expect(runDebate(newState('PLAN', 'feat/x'), PATHS, h.deps)).rejects.toThrow(Pause);
    expect(h.waits).toEqual([]);
  });

  it('near the weekly limit it asks once whether to use the rest', async () => {
    const weekly = at(92);
    const r = await run({ limits: () => ({ weekly }), asks: ['y'] });
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].question).toContain('92%');
    expect(r.state.phase).toBe('done');
    await expect(run({ limits: () => ({ weekly }), asks: ['n'] })).rejects.toThrow(Pause);
  });

  it('the commit message is a small step: 95 % does not hold it', async () => {
    const h = makeDeps({ limits: () => ({ fiveHour: at(95), weekly: at(95) }), agents: { [IMPL]: [ok({ message: 'feat(a): b', questions: [] })] } });
    await commitMessage({ ...newState('PLAN', 'feat/x'), phase: 'done' }, h.deps);
    expect(h.events).toEqual([`call:${IMPL}`]);
  });
});

describe('call log for devloop stats', () => {
  const stats = { ms: 60_000, effort: 'high', tokens: { input: 1000, cacheRead: 50_000, cacheWrite: 9000, output: 2000 }, context: { 'npm test': { calls: 2, chars: 40_000 }, Read: { calls: 1, chars: 4000 } } };

  // The CLI reports the total of the session so far.
  const total = (n: number) => ({ ...stats, tokens: { input: 1000 * n, cacheRead: 50_000 * n, cacheWrite: 9000 * n, output: 2000 * n } });

  it('records every run with its own share of the session total, failed runs too', async () => {
    const failed = agentError('late', { started: true, cost: 2 });
    failed.run = stats;
    const r = await run({
      agents: { [IMPL]: [{ ...ok(impl(), 1), run: stats }, { ...ok(impl(), 4), run: total(2) }, ok(impl())], [CRITIC]: [failed, { ...ok(review(finding('C-9', false)), 3), run: total(2) }] },
      asks: ['r'],
    });
    expect(r.state.calls.map((c) => [c.name, c.phase, c.round, c.model, c.costUsd])).toEqual([
      [IMPL, 'implementation', 1, 'opus', 1], [IMPL, 'implementation', 1, 'opus', 3],
      [CRITIC, 'implementation', 1, 'opus', 2], [CRITIC, 'implementation', 1, 'opus', 1],
    ]);

    const text = renderStats(r.state);
    expect(text).toMatch(/^implementer +opus high +2 +2m 0s +\$4\.00 +20k +100k +4k$/m);
    expect(text).toMatch(/^Total +4 +4m 0s +\$7\.00/m);
    expect(text).toMatch(/^npm test +8 +40k$/m);
    expect(text.indexOf('npm test')).toBeLessThan(text.indexOf('Read'));
    expect(text).toContain('Findings over all rounds: 1, blocking 0.');
    expect(text).toContain('Implementation 1, Review 1');
  });

  it('works before the first call', () => {
    expect(renderStats(newState('PLAN', 'feat/x'))).toContain('Nothing yet.');
  });
});
