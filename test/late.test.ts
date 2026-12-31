// The answer to an open question, in every stage of its branch.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN, agents, job, keys, none, o, owner, plan, planned, project, read, repo } from './planning.ts';
import { run } from '../debate/main.ts';
import { freshState, writeState } from '../debate/project.ts';
import type { AgentCall, Question } from '../debate/types.ts';
import { openQuestions } from '../plan/questions.ts';
import { answerQuestion, newPlan } from '../plan/run.ts';
import { git, write } from './gitrepo.ts';
import { impl, waits } from './harness.ts';

describe('the answer to an open question', () => {
  const MARK = '// temporary: Q-1, see docs/QUESTIONS.md\n';
  const LATE = { same: false, rules: [], code: ['Remove the limit'], branch: '', content: '', ...plan('no limit') };
  // The plan with one postponed question.
  const postponed = async (dir: string, q = waits('Limit?')) => (await planned(dir, [q], { replies: [{ later: true }], asks: q.sensitive === 'no' ? ['r', 'y'] : ['y'] })).p;
  // Its debate too, in which the implementer leaves the comment.
  const built = async (dir: string, q?: Question) => {
    const p = await postponed(dir, q);
    write(dir, 'src/a.ts', `${MARK}const max = 10;\n`);
    const state = freshState(p, o.pluginRoot, read(dir, PLAN), PLAN, 'max');
    const result = await run(p, state, o, owner().ui);
    agents.calls = [];
    return { p: await project(dir), result };
  };

  it('before the debate only the plan follows it, after the owner accepts what changes', async () => {
    const dir = repo();
    const p = await postponed(dir);
    agents.script['planner: a late answer'] = { ...LATE, rules: [{ file: 'docs/rules/invoices.md', old: '', new: '- No limit.' }] };
    const { ui, seen } = owner({ replies: ['No limit'] });
    const result = await answerQuestion(p, 'Q-1', o, ui);
    expect(result.code).toBe(0);
    expect(seen.texts[0]).toContain('removed: - final');
    expect(seen.texts[0]).toContain('added: - no limit');
    expect(read(dir, PLAN)).toMatch(/- no limit[\s\S]*## Decisions\n- Limit\? No limit\n$/);
    expect(read(dir, 'docs/rules/invoices.md')).toContain('- No limit.');
    expect(openQuestions(dir)).toEqual([]);
  });

  it('the answer that already holds only closes it: no agent, no comment left', async () => {
    const dir = repo();
    const { p } = await built(dir);
    expect(openQuestions(dir)[0].files).toEqual(['src/a.ts']);
    await answerQuestion(p, 'Q-1', o, owner({ replies: ['A: option a'] }).ui);
    expect(agents.calls).toEqual([]);
    expect(read(dir, 'src/a.ts')).toBe('const max = 10;\n');
    expect(read(dir, PLAN)).toContain('- Limit? A: option a');
    expect(openQuestions(dir)).toEqual([]);
  });

  it('on a built branch a short debate changes the code, with the security reviewer for a sensitive one', async () => {
    const dir = repo();
    const { p, result: first } = await built(dir, waits('Who?', { sensitive: 'access', strictest: 'nobody' }));
    expect(first.text).toContain('NOT READY FOR A PR');
    agents.script['planner: a late answer'] = LATE;
    agents.script.implementer = (req: AgentCall) => {
      if (JSON.stringify(req.schema).includes('"message"')) return { message: 'feat(export): add the export', ...none };
      write(dir, 'src/a.ts', 'const max = Infinity;\n');
      return impl();
    };
    const result = await answerQuestion(p, 'Q-1', o, owner({ replies: ['Admins'] }).ui);
    expect(keys().slice(0, 4)).toEqual(['planner: a late answer', expect.stringMatching(/^implementer: /), expect.stringMatching(/^critic: /), expect.stringMatching(/^reviewer-security: /)]);
    expect(agents.calls[1].req.prompt).toContain('Admins');
    expect(result.code).toBe(0);
    expect(result.text).not.toContain('NOT READY');
    expect(openQuestions(dir)).toEqual([]);
  });

  it('what the planner asks because of the answer is a decision too, and one of those can wait', async () => {
    const dir = repo();
    const { p } = await built(dir);
    agents.script['planner: a late answer'] = { ...LATE, questions: [waits('Which order?'), waits('Which name?')] };
    agents.script['planner: Owner answers'] = LATE;
    await answerQuestion(p, 'Q-1', o, owner({ replies: ['No limit', 'By date', { later: true }], asks: ['r'] }).ui);
    expect(read(dir, PLAN)).toMatch(/## Decisions\n- Limit\? No limit\n- Which order\? By date\n- Q-2 Which name\? Open, for now: A \(by the recommendation\)/);
    const { prompt } = agents.calls.find((c) => c.req.agent === 'implementer')!.req;
    expect(prompt).toContain('No limit; Which order? By date; Which name? Postponed as Q-2.');
    expect(openQuestions(dir).map((e) => e.id)).toContain('Q-2');
  });

  it('a comment that stays in the code keeps the question open', async () => {
    const dir = repo();
    const { p } = await built(dir);
    agents.script['planner: a late answer'] = LATE;
    const result = await answerQuestion(p, 'Q-1', o, owner({ replies: ['No limit'] }).ui);
    expect(result.text).toContain('Q-1 stays open');
    expect(openQuestions(dir)[0].answer).toBe('No limit');
  });

  it('on a merged branch it becomes a new branch in the roadmap, which closes the question', async () => {
    const dir = repo();
    await built(dir);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'feat(a): list');
    git(dir, 'switch', '-q', 'main');
    git(dir, 'merge', '-q', '--ff-only', 'feat/invoice-list');
    agents.script['planner: a late answer'] = { ...LATE, branch: 'feat/no-limit', content: 'Remove the limit' };
    const result = await answerQuestion(await project(dir), 'Q-1', o, owner({ replies: ['No limit'] }).ui);
    expect(result.text).toContain('feat/no-limit');
    const p = await project(dir);
    expect(p.roadmap[0].branches).toEqual(['feat/invoice-list', 'feat/invoice-export', 'feat/no-limit']);
    expect(p.open).toMatchObject([{ id: 'Q-1', branch: 'feat/no-limit', answer: 'No limit' }]);
    expect(read(dir, PLAN)).toContain('- Limit? No limit (applied by the branch feat/no-limit)');

    // Its own plan hears about it, and its debate closes it once the comment is gone.
    agents.calls = [];
    await newPlan(p, job(p, 'feat/no-limit'), o, owner({ asks: ['y'] }).ui);
    expect(agents.calls[0].req.prompt).toContain('must be applied by this branch');
    write(dir, 'src/a.ts', 'const max = Infinity;\n');
    const here = await project(dir);
    const path = 'docs/plans/feat/no-limit.md';
    await run(here, freshState(here, o.pluginRoot, read(dir, path), path, 'max'), o, owner().ui);
    expect(agents.calls.at(-1)!.req.prompt).toContain('No limit. This is final');
    expect(openQuestions(dir)).toEqual([]);
  });

  it('an answer written in the file is applied after a yes, and nothing changes after a no', async () => {
    const dir = repo();
    const p = await postponed(dir);
    write(dir, 'docs/QUESTIONS.md', read(dir, 'docs/QUESTIONS.md').replace('- Answer:', '- Answer: No limit'));
    const before = read(dir, PLAN);
    await answerQuestion(p, 'Q-1', o, owner({ asks: ['n'] }).ui);
    expect(read(dir, PLAN)).toBe(before);
    agents.script['planner: a late answer'] = LATE;
    await answerQuestion(p, 'Q-1', o, owner({ asks: ['y'] }).ui);
    expect(read(dir, PLAN)).toContain('- Limit? No limit');
  });

  it('a no to the changes leaves everything as it was', async () => {
    const dir = repo();
    const p = await postponed(dir);
    agents.script['planner: a late answer'] = LATE;
    const before = [read(dir, PLAN), read(dir, 'docs/QUESTIONS.md')];
    const result = await answerQuestion(p, 'Q-1', o, owner({ replies: ['No limit'], confirms: [null] }).ui);
    expect(result.text).toContain('Nothing changed.');
    expect([read(dir, PLAN), read(dir, 'docs/QUESTIONS.md')]).toEqual(before);
  });

  it('during a paused debate the agents get it with the resume', async () => {
    const dir = repo();
    const p = await postponed(dir);
    const state = freshState(p, o.pluginRoot, read(dir, PLAN), PLAN, 'max');
    writeState(join(p.dir, 'state.json'), { ...state, rounds: [{ phase: 'implementation', round: 1, asked: true }] });
    write(dir, 'src/a.ts', MARK);
    agents.script['planner: a late answer'] = LATE;
    const result = await answerQuestion(await project(dir), 'Q-1', o, owner({ replies: ['No limit'] }).ui);
    expect(result.text).toContain('when you resume it');
    const { saved } = await project(dir);
    expect(saved!.answers.at(-1)!.answer).toContain('remove every comment that names Q-1');
    expect(saved!.plan).toContain('- no limit');
  });

  it('from another branch it names the switch and changes nothing', async () => {
    const dir = repo();
    await built(dir);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'feat(a): list');
    git(dir, 'switch', '-q', 'main');
    git(dir, 'checkout', '-q', 'feat/invoice-list', '--', 'docs/QUESTIONS.md');
    const result = await answerQuestion(await project(dir), 'Q-1', o, owner().ui);
    expect(result).toMatchObject({ code: 1, text: expect.stringContaining('git switch feat/invoice-list') });
  });
});
