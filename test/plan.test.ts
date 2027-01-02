// Planning from the first screen to the files.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BEFORE, BODY, CONFIG, PLAN, agent, agents, branch, job, keys, none, o, owner, plan, planned, project, read, repo } from './planning.ts';
import { run } from '../debate/main.ts';
import { freshState } from '../debate/project.ts';
import type { AgentCall } from '../debate/types.ts';
import { openQuestions, parseQuestions } from '../plan/questions.ts';
import { continuePlan, newPlan } from '../plan/run.ts';
import { commit, git, gitEnv, sha, tempRepo, write } from './gitrepo.ts';
import { blocks, waits } from './harness.ts';

describe('a new plan', () => {
  it('for a branch of the roadmap: shared decisions, draft, two agents ask, final plan, a new branch', async () => {
    const dir = repo();
    agents.script['planner: shared decisions'] = { rules: [{ file: 'docs/rules/invoices.md', old: '', new: '- In euros.' }], records: [{ title: 'Codes', text: 'Why.' }], ...none };
    agents.script[`critic: ${BEFORE}`] = { questions: [waits('Which order?')] };
    const { result, seen } = await planned(dir, [waits('How many?')], { replies: ['Ten', 'By date'] });

    expect(keys()).toEqual(['planner: shared decisions', 'planner: draft', `implementer: ${BEFORE}`, 'implementer: Owner answers', `critic: ${BEFORE}`, 'critic: Owner answers', 'planner: final plan']);
    // They run on the planning model and cannot write.
    expect(agents.calls.every((c) => c.req.model === 'opus' && c.req.effort === 'high' && c.req.readOnly)).toBe(true);
    expect(result).toMatchObject({ code: 0, plan: PLAN });
    expect(branch(dir)).toBe('feat/invoice-list');
    expect(read(dir, PLAN)).toBe(`# feat/invoice-list\n\nPlanned on: ${sha(dir).slice(0, 7)}\n\n${BODY.replace('- r', '- final')}\n\n## Decisions\n- How many? Ten\n- Which order? By date\n`);
    // The critic sees the implementer's answers, and the shared rules are written and named in the config.
    expect(agents.calls[4].req.prompt).toContain('- How many? Ten');
    expect(read(dir, 'docs/rules/invoices.md')).toContain('- In euros.');
    expect(existsSync(join(dir, 'docs/adr/001-codes.md'))).toBe(true);
    expect(JSON.parse(read(dir, '.claude/devloop.json')).docs).toEqual({ rules: ['docs/RULES.md'], adr: 'docs/adr' });
    expect(seen.texts.map((t) => t.split('\n')[0])).toEqual(['Shared decisions of this phase', 'Plan of feat/invoice-list']);
    // The next branch of the phase has them already.
    git(dir, 'switch', '-q', 'main');
    agents.calls = [];
    agents.script[`critic: ${BEFORE}`] = none;
    const p = await project(dir);
    await newPlan(p, job(p, 'feat/invoice-export'), o, owner({ asks: ['n'] }).ui);
    expect(keys()).not.toContain('planner: shared decisions');
  });

  it('without answers there is no extra planner call, and a no to the branch leaves the commands', async () => {
    const dir = repo();
    const { result } = await planned(dir, [], { asks: ['n'] });
    expect(keys()).not.toContain('planner: final plan');
    expect(result.text).toContain('git switch --no-track -c feat/invoice-list main');
    expect(result.plan).toBeUndefined();
    expect(branch(dir)).toBe('main');
  });

  it('shows the cost only when the run says so', async () => {
    const logs = async (showCost: boolean) => {
      const p = await project(repo());
      const { ui, seen } = owner({ asks: ['n'] });
      await newPlan(p, job(p, 'feat/invoice-list'), { ...o, showCost }, ui);
      return seen.logs.join();
    };
    expect(await logs(false)).not.toContain('$');
    expect(await logs(true)).toContain('left · $0.00');
  });

  it('the owner reads the plan and asks for a change; a plan without a section goes back to the planner', async () => {
    const dir = repo();
    agents.script['planner: change'] = { plan: '## Rules\n\n- x', ...none };
    agents.script['planner: correct'] = plan('shorter');
    const { seen } = await planned(dir, [], { confirms: ['make it shorter', true] });
    const change = agents.calls.find((c) => c.key === 'planner: change')!;
    expect(change.req.prompt).toContain('make it shorter');
    expect(agents.calls.find((c) => c.key === 'planner: correct')!.req.prompt).toContain('Acceptance criteria');
    expect(seen.texts).toHaveLength(2);
    expect(read(dir, PLAN)).toContain('- shorter');
  });

  it('for a task in the owner\'s words: languages once, then the task and the name of the branch', async () => {
    const dir = repo({ verify: 'true' });
    const p = await project(dir);
    const { ui, seen } = owner({ replies: ['Dutch', 'English: the language of most code', 'An export', 'wrong name', 'feat/my-export'], asks: ['y'] });
    await newPlan(p, { branches: [], agent }, o, ui);
    expect(JSON.parse(read(dir, '.claude/devloop.json')).language).toEqual({ questions: 'Dutch', documents: 'English' });
    expect(agents.calls[0].req.prompt).toContain('An export');
    expect(agents.calls[0].req.prompt).toContain('ask or tell the owner (questions, options, reasons): Dutch.');
    expect(seen.logs.join()).toContain('"wrong name"');
    expect(existsSync(join(dir, 'docs/plans/feat/my-export.md'))).toBe(true);
    expect(branch(dir)).toBe('feat/my-export');
  });

  it('all branches of a phase: one that waits for an answer does not hold the others', async () => {
    const dir = repo();
    agents.script[`implementer: ${BEFORE}`] = (_req: AgentCall, n: number) => ({ questions: n === 0 ? [blocks('Base?')] : [] });
    const p = await project(dir);
    const { ui } = owner({ replies: [{ later: true }] });
    const result = await newPlan(p, job(p, 'feat/invoice-list', 'feat/invoice-export'), o, ui);
    expect(result.text).toContain('Plans ready: docs/plans/feat/invoice-export.md.');
    expect(result.text).toContain('Waiting for your answer: feat/invoice-list.');
    expect(keys().filter((k) => k === 'planner: shared decisions')).toHaveLength(1);
    expect(branch(dir)).toBe('main');
  });

  it('needs a first commit', async () => {
    const dir = tempRepo();
    write(dir, '.claude/devloop.json', JSON.stringify(CONFIG));
    expect(await newPlan(await project(dir), { branches: [], agent }, o, owner().ui)).toMatchObject({ code: 1 });
  });
});

describe('a new branch from the latest main', () => {
  it('starts from origin when it is ahead, and takes the new plan along', async () => {
    const dir = repo();
    const remote = tempRepo('remote-');
    git(remote, 'checkout', '-q', '--orphan', 'x');
    git(dir, 'remote', 'add', 'origin', remote);
    git(dir, 'push', '-q', 'origin', 'main');
    const other = tempRepo('other-');
    git(other, 'pull', '-q', remote, 'main');
    commit(other, 'feat(a): newer', 'new.txt');
    git(other, 'push', '-q', remote, 'HEAD:main');
    await planned(dir);
    expect(branch(dir)).toBe('feat/invoice-list');
    expect(sha(dir)).toBe(sha(other));
    expect(existsSync(join(dir, PLAN))).toBe(true);
    // No upstream, so a later push cannot go to main.
    expect(git(dir, 'config', '--get-regexp', '^branch\\..*merge|.*').stdout).not.toContain('branch.feat/invoice-list');
  });
});

describe('a question that waits', () => {
  it('blocking: the plan is unfinished, its debate cannot start, and it goes on from the same step', async () => {
    const dir = repo();
    const { result, p } = await planned(dir, [blocks('Base?'), waits('Two?')], { replies: [{ later: true }, 'two', { later: true }] });
    expect(result).toMatchObject({ code: 2 });
    expect(result.text).toContain('Q-1');
    expect(read(dir, PLAN)).toContain('- Q-1 Base? Open, blocks the work (docs/QUESTIONS.md)');
    expect(openQuestions(dir)).toMatchObject([{ id: 'Q-1', branch: 'feat/invoice-list', blocks: true, now: 'nothing, the plan waits' }]);
    expect(p.unfinished).toEqual([{ branch: 'feat/invoice-list', detail: 'waits for your answer: Q-1' }]);

    git(dir, 'switch', '-q', '-c', 'feat/invoice-list');
    const here = await project(dir);
    const refused = await run(here, freshState(here, o.pluginRoot, read(dir, PLAN), PLAN, 'max'), o, owner().ui);
    expect(refused).toMatchObject({ code: 1, text: expect.stringContaining('Q-1 Base?') });

    agents.calls = [];
    const done = await continuePlan(here, 'feat/invoice-list', o, owner({ replies: ['one'] }).ui);
    expect(done.plan).toBe(PLAN);
    expect(keys()).toEqual(['implementer: Owner answers', `critic: ${BEFORE}`, 'planner: final plan']);
    expect(read(dir, PLAN)).toMatch(/## Decisions\n- Two\? two\n- Base\? one\n$/);
    expect(openQuestions(dir)).toEqual([]);
    expect((await project(dir)).unfinished).toEqual([]);
  });

  it('it goes on on another computer from the files in git alone', async () => {
    const dir = repo();
    await planned(dir, [blocks('Base?'), waits('Two?')], { replies: [{ later: true }, 'two', { later: true }] });
    spawnSync('rm', ['-r', join(dir, '.debate')]);
    agents.calls = [];
    const p = await project(dir);
    expect(p.unfinished).toHaveLength(1);
    await continuePlan(p, 'feat/invoice-list', o, owner({ replies: ['one'], asks: ['n'] }).ui);
    expect(keys()[0]).toBe(`implementer: ${BEFORE}`);
    expect(read(dir, PLAN)).toMatch(/## Decisions\n- Two\? two\n- Base\? one\n$/);
  });

  it('not blocking: the plan is ready and says what holds for now', async () => {
    const dir = repo();
    const { result } = await planned(dir, [waits('Limit?')], { replies: [{ later: true }], asks: ['r', 'y'] });
    expect(result.plan).toBe(PLAN);
    expect(read(dir, PLAN)).toContain('- Q-1 Limit? Open, for now: A (by the recommendation) (docs/QUESTIONS.md)');
  });
});

describe('the plan before its debate', () => {
  const debateOf = async (dir: string) => {
    const p = await project(dir);
    return { p, state: freshState(p, o.pluginRoot, read(dir, PLAN), PLAN, 'max') };
  };

  it('is not compared when only the plan and the lists changed', async () => {
    const dir = repo();
    await planned(dir);
    commit(dir, 'docs(plan): add', PLAN.replace('list', 'other'));
    agents.calls = [];
    const { p, state } = await debateOf(dir);
    const result = await run(p, state, o, owner().ui);
    expect(result.code).toBe(0);
    expect(keys().some((k) => k.startsWith('planner'))).toBe(false);
  });

  it('is compared after a change in the code; what still fits only gets the new commit', async () => {
    const dir = repo();
    await planned(dir);
    commit(dir, 'feat(a): code', 'src/a.ts');
    agents.script['planner: does the plan still fit'] = { fits: true, ...plan() };
    const { p, state } = await debateOf(dir);
    const { ui, seen } = owner();
    await run(p, state, o, ui);
    expect(agents.calls.find((c) => c.key.includes('still fit'))!.req.prompt).toContain('`src/a.ts`');
    expect(seen.texts).toEqual([]);
    expect(read(dir, PLAN)).toContain(`Planned on: ${sha(dir).slice(0, 7)}`);
    expect(state.phase).toBe('done');
  });

  it('what no longer fits is asked, shown and used by the debate; earlier decisions stay', async () => {
    const dir = repo();
    await planned(dir, [waits('Old?')], { replies: ['kept'] });
    commit(dir, 'feat(a): code', 'src/a.ts');
    agents.script['planner: does the plan still fit'] = { fits: false, ...plan('r', [waits('Which now?')]) };
    agents.script['planner: Owner answers'] = { fits: false, ...plan('changed') };
    const { p, state } = await debateOf(dir);
    const { ui, seen } = owner({ replies: ['the new one'] });
    await run(p, state, o, ui);
    expect(seen.texts).toHaveLength(1);
    expect(state.plan).toContain('- changed');
    expect(state.plan).toMatch(/## Decisions\n- Old\? kept\n- Which now\? the new one\n$/);
    expect(read(dir, PLAN)).toBe(state.plan);
  });

  it('a plan devloop did not make stays as it is', async () => {
    const dir = repo();
    git(dir, 'switch', '-q', '-c', 'feat/invoice-list');
    write(dir, PLAN, BODY);
    const { p, state } = await debateOf(dir);
    await run(p, state, o, owner().ui);
    expect(state.plan).toBe(BODY);
  });
});

describe('devloop plan check', () => {
  const check = (dir: string, path: string) => spawnSync('node', [join(o.pluginRoot, 'bin/devloop.mjs'), 'plan', 'check', path], { cwd: dir, encoding: 'utf8', env: gitEnv });
  it('reads a plan as the debate does and names what still blocks it', async () => {
    const dir = repo();
    await planned(dir, [blocks('Base?')], { replies: [{ later: true }] });
    expect(check(dir, PLAN)).toMatchObject({ status: 0, stdout: expect.stringMatching(/Paths: src\/export\n[\s\S]*Unfinished: Q-1/) });
    write(dir, 'bad.md', '## Rules\n\n- r\n');
    expect(check(dir, 'bad.md')).toMatchObject({ status: 1, stderr: expect.stringContaining('Acceptance criteria') });
  });
});

it('the example in the planning text is the form the script reads', () => {
  const text = read(o.pluginRoot, 'skills/plan/references/planning.md');
  const [e] = parseQuestions(/```markdown\n([\s\S]*?)```/.exec(text)![1]);
  expect(e).toMatchObject({ id: 'Q-3', branch: 'feat/invoice-export', blocks: false, sensitive: '', now: '10,000 (by the recommendation)', files: undefined, answer: '' });
  expect(e.options).toHaveLength(2);
});
