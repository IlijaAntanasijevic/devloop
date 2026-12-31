// The files of the planning (open questions, roadmap, plan, rules), and what the debate does with a question that is not answered at once.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newState, progress, runDebate, startLate } from '../debate/loop.ts';
import { nextSteps, renderReport } from '../debate/report.ts';
import { renderStats } from '../debate/stats.ts';
import { Pause } from '../debate/types.ts';
import type { State } from '../debate/types.ts';
import { answerLines, bodyOf, decisionsOf, openLine, planFile, plannedOn, resolveDecision } from '../plan/file.ts';
import { addQuestion, changeQuestion, closeQuestion, markedFiles, nowText, openQuestions, parseQuestions, removeMarks, renderQuestion, sameAsNow, settleFiles } from '../plan/questions.ts';
import type { OpenQuestion } from '../plan/questions.ts';
import { addBranch, parseRoadmap } from '../plan/roadmap.ts';
import { applyRules, writeAll } from '../plan/rules.ts';
import { git, tempRepo, write } from './gitrepo.ts';
import { agentsOf, blocks, finding, impl, makeDeps, named, ok, question, review, waits } from './harness.ts';
import type { Opts } from './harness.ts';

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');
const FILE = 'docs/QUESTIONS.md';
const open = (o: Partial<OpenQuestion> = {}): Omit<OpenQuestion, 'id' | 'answer'> => ({
  question: 'How many rows?', options: [{ label: '10,000 (Recommended)', description: 'opens in Excel' }, { label: 'No limit', description: 'can time out' }],
  branch: 'feat/a-b', blocks: false, why: 'works with any limit', sensitive: '', now: '10,000 (by the recommendation)', ...o,
});

describe('docs/QUESTIONS.md', () => {
  it('reads back what it writes, also with line breaks and colons from an agent', () => {
    const e: OpenQuestion = { ...open({ files: ['src/a.ts', 'src/b.ts'], sensitive: 'access' }), id: 'Q-3', answer: 'No limit' };
    expect(parseQuestions(`# Open questions\n\n${renderQuestion(e)}`)).toEqual([e]);
    const odd = { ...e, question: 'Two\nlines?', options: [{ label: 'a: b', description: 'c: d\ne' }], files: undefined, answer: '' };
    expect(parseQuestions(renderQuestion(odd))).toEqual([{ ...odd, question: 'Two lines?', options: [{ label: 'a - b', description: 'c: d e' }] }]);
  });

  it('a mark it cannot read holds the work, and an answer may take more lines', () => {
    const [e] = parseQuestions('## Q-1 X?\n\n- Branch: feat/a-b\n- Blocks: maybe\n- Answer: no\n  more than ten\n');
    expect(e).toMatchObject({ blocks: true, answer: 'no more than ten', files: undefined, sensitive: '' });
  });

  it('adds, changes and closes one part and leaves the rest as the owner wrote it', () => {
    const root = tempRepo();
    expect(openQuestions(root)).toEqual([]);
    expect(addQuestion(root, open())).toBe('Q-1');
    expect(addQuestion(root, open({ question: 'Second?' }))).toBe('Q-2');
    write(root, FILE, read(root, FILE).replace('- Files: not built yet\n- Answer:\n\n## Q-2', '- Files: not built yet\n- Answer:\n\nMy own note.\n\n## Q-2'));
    changeQuestion(root, 'Q-2', { answer: 'yes' });
    expect(read(root, FILE)).toContain('My own note.');
    expect(openQuestions(root).map((e) => [e.id, e.answer])).toEqual([['Q-1', 'My own note.'], ['Q-2', 'yes']]);
    closeQuestion(root, 'Q-1');
    expect(openQuestions(root).map((e) => e.id)).toEqual(['Q-2']);
    expect(read(root, FILE)).toMatch(/^# Open questions\n/);
  });

  it('never gives an ID that the code or a plan still uses', () => {
    const root = tempRepo();
    write(root, 'src/a.ts', '// temporary: Q-7, see docs/QUESTIONS.md\n');
    expect(addQuestion(root, open())).toBe('Q-8');
    write(root, 'docs/plans/feat/a-b.md', '## Decisions\n- Q-12 X? Open, for now: y (docs/QUESTIONS.md)\n');
    expect(addQuestion(root, open())).toBe('Q-13');
  });

  it('what holds without an answer', () => {
    const q = waits('X?', { options: [{ label: 'Ten (Recommended)', description: 'd' }] });
    expect(nowText(q, 'recommendation', 'planning')).toBe('Ten (by the recommendation)');
    expect(nowText(q, 'leave-out', 'planning')).toBe('left out');
    expect(nowText({ ...q, strictest: 'nobody has access' }, 'strictest', 'planning')).toBe('nobody has access (the strictest variant)');
    expect(nowText(q, 'wait', 'planning')).toBe('nothing, the plan waits');
    expect(sameAsNow({ ...open(), id: 'Q-1', answer: '' }, '10,000 (Recommended): opens in Excel')).toBe(true);
    expect(sameAsNow({ ...open(), id: 'Q-1', answer: '' }, 'No limit: can time out')).toBe(false);
    expect(sameAsNow({ ...open({ now: 'left out' }), id: 'Q-1', answer: '' }, '10,000 (Recommended): opens in Excel')).toBe(false);
  });

  it('finds the files by the comment, new files too; Q-1 is not Q-10', () => {
    const root = tempRepo();
    addQuestion(root, open());
    write(root, 'src/a.ts', '// temporary: Q-1, see docs/QUESTIONS.md\nconst max = 10;\n');
    write(root, 'src/b.ts', '// temporary: Q-10, see docs/QUESTIONS.md\n');
    write(root, 'docs/plans/x.md', 'temporary: Q-1, see\n');
    expect(markedFiles(root, 'Q-1')).toEqual(['src/a.ts']);
    settleFiles(root, 'feat/a-b', true);
    expect(openQuestions(root)[0].files).toEqual(['src/a.ts']);
  });

  it('an answered question leaves the list only when its comment is gone from the code', () => {
    const root = tempRepo();
    addQuestion(root, open());
    changeQuestion(root, 'Q-1', { answer: 'No limit' });
    write(root, 'src/a.ts', '// temporary: Q-1, see docs/QUESTIONS.md\n');
    settleFiles(root, 'feat/a-b', true);
    expect(openQuestions(root)).toHaveLength(1);
    write(root, 'src/a.ts', '');
    settleFiles(root, 'feat/other-one', true);
    settleFiles(root, 'feat/a-b', false);
    expect(openQuestions(root)).toHaveLength(1);
    settleFiles(root, 'feat/a-b', true);
    expect(openQuestions(root)).toEqual([]);
  });

  it('removes only lines that are a comment alone and names the others', () => {
    const root = tempRepo();
    write(root, 'a.ts', '  // temporary: Q-1, see docs/QUESTIONS.md\nconst max = 10;\n// temporary: Q-10, see docs/QUESTIONS.md\n');
    write(root, 'b.ts', 'const max = 10; // temporary: Q-1, see docs/QUESTIONS.md\n');
    expect(removeMarks(root, 'Q-1')).toEqual(['b.ts']);
    expect(read(root, 'a.ts')).toBe('const max = 10;\n// temporary: Q-10, see docs/QUESTIONS.md\n');
    expect(read(root, 'b.ts')).toContain('const max = 10;');
  });
});

describe('roadmap', () => {
  const valid = (b: string) => /^(feat|fix|chore)\//.test(b);
  const TEXT = '# Roadmap\n\nIntro `feat/not-one`.\n\n## Phase 1: base\n\n| Branch | What |\n|---|---|\n| `feat/a-one` | First |\n| `feat/a-two` | Second, after `feat/a-one` |\n| `src/a` | a path |\n\n## Notes\n\nText.\n\n## Phase 2\n\n- [ ] `feat/b-one`: list\n- [x] `chore/b-two`: done\n';

  it('a heading with branches is a phase; paths and names in the text are not branches', () => {
    expect(parseRoadmap(TEXT, valid).map(({ name, branches }) => ({ name, branches }))).toEqual([
      { name: 'Phase 1: base', branches: ['feat/a-one', 'feat/a-two'] },
      { name: 'Phase 2', branches: ['feat/b-one', 'chore/b-two'] },
    ]);
    expect(parseRoadmap('', valid)).toEqual([]);
  });

  it('a new branch goes into the phase of the one it changes, in the same form', () => {
    const table = addBranch(TEXT, 'feat/a-one', 'fix/a-three', 'With a | sign');
    expect(table).toContain('|\n| `fix/a-three` | With a \\| sign |\n\n## Notes');
    expect(parseRoadmap(table, valid)[0].branches).toEqual(['feat/a-one', 'feat/a-two', 'fix/a-three']);
    expect(parseRoadmap(addBranch(TEXT, 'feat/b-one', 'fix/b-three', 'X'), valid)[1].branches).toContain('fix/b-three');
  });

  it('without its phase it gets a section of its own, once', () => {
    const one = addBranch('', 'feat/gone-now', 'fix/x-one', 'X');
    expect(addBranch(one, 'feat/gone-now', 'fix/x-two', 'Y')).toBe('# Roadmap\n\n## Later changes\n\n- `fix/x-one`: X\n- `fix/x-two`: Y\n');
  });
});

describe('plan file', () => {
  const BODY = '## Rules\n\n- r\n\n## Paths\n\n- src';
  it('keeps the sections, the decisions and the commit apart', () => {
    const e = { ...open(), id: 'Q-3', answer: '' };
    const lines = answerLines([
      { phase: 'planning', round: 1, agent: 'critic', question: 'Which format?', answer: 'CSV (Recommended):\nsimple' },
      { phase: 'planning', round: 1, agent: 'critic', question: e.question, answer: 'Postponed as Q-3.', postponed: 'Q-3' },
    ], [e]);
    expect(lines).toEqual(['- Which format? CSV: simple', '- Q-3 How many rows? Open, for now: 10,000 (by the recommendation) (docs/QUESTIONS.md)']);
    const text = planFile('feat/a-b', 'abc1234', BODY, lines);
    expect(plannedOn(text)).toBe('abc1234');
    expect(bodyOf(text)).toBe(BODY);
    expect(decisionsOf(text)).toEqual(lines);
    expect(decisionsOf(resolveDecision(text, 'Q-3', e.question, 'No limit'))).toEqual([lines[0], '- How many rows? No limit']);
    expect(openLine({ ...e, blocks: true })).toContain('Open, blocks the work');
    expect(planFile('x', 'abc1234', BODY, [])).not.toContain('Decisions');
  });
});

describe('rules of the project', () => {
  const root = () => mkdtempSync(join(tmpdir(), 'rules-'));
  it('a new area gets a file, a line in the index and a place in the config; a decision gets the next number', () => {
    const dir = root();
    write(dir, 'docs/decisions/007-old.md', 'x');
    const r = applyRules(dir, { rules: ['CLAUDE.md'], adr: 'docs/decisions' }, {
      rules: [{ file: 'docs/rules/open-invoices.md', old: '', new: '- One per month.' }, { file: 'docs/rules/open-invoices.md', old: '', new: '- In euros.' }],
      records: [{ title: 'Errors as codes!', text: 'Why.' }],
    });
    expect(r.docs).toEqual({ rules: ['CLAUDE.md', 'docs/RULES.md'] });
    writeAll(dir, r.files);
    expect(read(dir, 'docs/rules/open-invoices.md')).toBe('# open invoices\n\n- One per month.\n- In euros.\n');
    expect(read(dir, 'docs/RULES.md').match(/open-invoices/g)).toHaveLength(2);
    expect(read(dir, 'docs/decisions/008-errors-as-codes.md')).toBe('# 008: Errors as codes!\n\nWhy.\n');
    expect(applyRules(dir, { rules: ['docs/RULES.md'], adr: '' }, { rules: [], records: [{ title: 'T', text: 'x' }] }).docs).toEqual({ adr: 'docs/adr' });
  });

  it('writes only into rule files, and changes only text that is there once', () => {
    const dir = root();
    write(dir, 'CLAUDE.md', 'one two two');
    const edit = (file: string, old: string, text = 'new') => () => applyRules(dir, { rules: ['CLAUDE.md'], adr: '' }, { rules: [{ file, old, new: text }], records: [] });
    for (const file of ['src/a.ts', '../x.md', 'docs/rules/../../x.md', '.claude/settings.json', '/etc/hosts']) expect(edit(file, '')).toThrow(/not a rules file/);
    expect(edit('CLAUDE.md', 'two')).toThrow(/occurs 2 times/);
    expect(edit('docs/rules/new.md', 'gone')).toThrow(/occurs 0 times/);
    expect(edit('CLAUDE.md', '', ' ')).toThrow(/empty/);
    expect(edit('CLAUDE.md', 'one', '$& $1')().files.get('CLAUDE.md')).toBe('$& $1 two two');
    expect(existsSync(join(dir, 'docs'))).toBe(false);
  });
});

const start = () => newState('PLAN', 'feat/a-b');
// The implementer asks these before the first line of code.
const asks = (...questions: object[]): Opts['agents'] => ({ implementer: (i) => ok(i === 0 ? { questions } : impl()) });
const run = (o: Opts, state = start()) => {
  const r = makeDeps(o);
  return { r, state, done: runDebate(state, [], r.deps) };
};

describe('a question the owner does not answer at once', () => {
  it('later asks once how to go on, and the agent works by it', async () => {
    const { r, state, done } = run({ agents: asks(waits('Limit?')), replies: [{ later: true }], asks: ['r'] });
    await done;
    expect([...r.list]).toMatchObject([['Q-1', { way: 'recommendation' }]]);
    expect(state.answers).toMatchObject([{ question: 'Limit?', postponed: 'Q-1' }]);
    const prompt = r.calls[1].prompt;
    expect(prompt).toContain('For now holds: A (by the recommendation)');
    expect(prompt).toContain('`temporary: Q-1, see docs/QUESTIONS.md`');
    expect(state.phase).toBe('done');
  });

  it('a choice for the whole project is remembered and not asked again', async () => {
    const { r, done } = run({ agents: asks(waits('One?'), waits('Two?')), replies: [{ later: true }, { later: true }], asks: ['x'] });
    await done;
    expect(r.questions).toHaveLength(1);
    expect(r.deps.questions.later()).toBe('leave-out');
    expect([...r.list.values()].map((x) => x.way)).toEqual(['leave-out', 'leave-out']);
    expect(r.calls[1].prompt).toContain('`left out: Q-2, see docs/QUESTIONS.md`');
  });

  it('for a sensitive one the strictest variant holds, whatever is remembered', async () => {
    const { r, state, done } = run({ agents: asks(waits('Who sees it?', { sensitive: 'access', strictest: 'nobody' })), replies: [{ later: true }], later: 'recommendation' });
    await done;
    expect([...r.list.values()][0].way).toBe('strictest');
    expect(state.answers[0].answer).toContain('nobody (the strictest variant)');
  });

  it('while the owner is away only a blocking question waits', async () => {
    const { r, done } = run({ agents: asks(waits('One?'), blocks('Two?')), replies: ['yes'], away: 'leave-out' });
    await done;
    expect(r.agentQuestions.map((q) => q.question)).toEqual(['Two?']);
    expect(r.list.size).toBe(1);
  });

  it('asking back goes to the same session and leaves the question open', async () => {
    const seen: (string[] | undefined)[] = [];
    const r = makeDeps({ agents: { implementer: (i) => ok(i === 0 ? { questions: [waits('Limit?')] } : i === 1 ? { answer: 'Because of Excel.' } : impl()) } });
    r.deps.answer = async (_agent, _q, _n, _total, talk) => {
      seen.push(talk && [...talk]);
      return seen.length > 1 ? 'Ten' : { ask: 'Why a limit?' };
    };
    const state = await runDebate(start(), [], r.deps);
    expect(r.calls[1]).toMatchObject({ resume: true, sessionId: r.calls[0].sessionId });
    expect(r.calls[1].prompt).toContain('The owner asks: Why a limit?');
    expect(seen).toEqual([undefined, ['You: Why a limit?', 'implementer: Because of Excel.']]);
    expect(state.answers.map((a) => a.answer)).toEqual(['Ten']);
  });

  it('a blocking one moves to the end; when it is alone the debate pauses and a resume comes back to it', async () => {
    const first = run({ agents: asks(blocks('Base?'), waits('Two?')), replies: [{ later: true }, 'two', { later: true }] });
    await expect(first.done).rejects.toThrow(Pause);
    expect(first.r.agentQuestions.map((q) => q.question)).toEqual(['Base?', 'Two?', 'Base?']);
    expect(first.state.answers.map((a) => a.answer)).toEqual(['two']);
    const saved: State = structuredClone(first.r.saves.at(-1)!);

    const second = run({ replies: ['one'] }, saved);
    await second.done;
    expect(second.r.agentQuestions.map((q) => q.question)).toEqual(['Base?']);
    // The questions are not looked for again, and both answers go back to the session that asked.
    expect(second.r.calls[0]).toMatchObject({ resume: true, sessionId: first.r.calls[0].sessionId });
    expect(second.r.calls[0].prompt).toContain('"one"');
    expect(second.r.calls[0].prompt).toContain('"two"');
    expect(saved.pending).toEqual({});
    expect(saved.phase).toBe('done');
  });

  it('an answer written in the file meanwhile is taken without asking', async () => {
    const first = run({ agents: asks(blocks('Base?')), replies: [{ later: true }] });
    await expect(first.done).rejects.toThrow('Q-1');
    first.r.list.get('Q-1')!.answer = 'from the file';
    const state = await runDebate(first.r.saves.at(-1)!, [], first.r.deps);
    expect(state.answers.map((a) => a.answer)).toEqual(['from the file']);
    expect(first.r.list.size).toBe(0);
  });

  it('questions whose session is gone get the whole task again after the answer', async () => {
    const state = start();
    state.pending = { 'implementer-implementation-1': [{ q: blocks('Base?'), n: 1, total: 1 }] };
    const { r, done } = run({ replies: ['one'] }, state);
    await done;
    expect(r.calls[0].resume).toBe(false);
    expect(r.calls[0].prompt).toContain('PLAN');
    expect(r.calls[0].prompt).toContain('"one"');
  });

  it('the first step always looks for questions, and compares them with the answers in the plan', async () => {
    const { r, done } = run({}, newState('## Rules\n\n- r\n\n## Decisions\n- Format? CSV', 'feat/a-b'));
    await done;
    expect(r.calls[0].prompt).toMatch(/nearly the same thing/);
    expect(r.calls[0].prompt).toContain('are not disputed as a finding');
  });
});

describe('a late answer after the debate', () => {
  const late = (sensitive: boolean) => ({ id: 'Q-1', question: 'Limit?', now: 'ten', answer: 'none', code: ['Remove the limit'], sensitive });
  const finished = async () => runDebate(start(), [], makeDeps().deps);

  it('runs only the implementer, verify and the critic, on top of the finished debate', async () => {
    const state = startLate(await finished(), late(false));
    expect(progress(state).remaining).toBe(3);
    const r = makeDeps();
    await runDebate(state, [], r.deps);
    expect(r.events).toEqual(['call:implementer', 'verify', 'call:critic']);
    expect(r.calls[0].prompt).toContain("The owner's answer: none");
    expect(state.phase).toBe('done');
    expect(state.rounds.map((x) => x.phase)).toEqual(['implementation', 'review', 'tools', 'late']);
  });

  it('a sensitive one also gets the security reviewer, whose finding opens another round', async () => {
    const state = startLate(await finished(), late(true));
    const r = makeDeps({ agents: { 'reviewer-security': (i) => ok(i === 0 ? review(finding('S-1')) : review()) } });
    await runDebate(state, [], r.deps);
    expect(agentsOf(r.calls)).toEqual(['implementer', 'critic', 'reviewer-security', 'implementer', 'critic', 'reviewer-security']);
    expect(named(r.calls, 'implementer')[1].prompt).toContain('S-1');
    expect(state.phase).toBe('done');
  });

  it('a second late answer starts its own rounds, and a finding dismissed before does not hide a new one', async () => {
    const state = startLate(await finished(), late(false));
    await runDebate(state, [], makeDeps({ agents: { critic: () => ok(review(finding('C-1'))) }, asks: ['d'] }).deps);
    startLate(state, { ...late(false), id: 'Q-2' });
    const rounds = state.round;
    const r = makeDeps({ agents: { critic: (i) => ok(i === 0 ? review(finding('C-1')) : review()) } });
    await runDebate(state, [], r.deps);
    expect(rounds).toBeGreaterThan(1);
    expect(named(r.calls, 'critic')).toHaveLength(2);
  });
});

describe('what the owner reads at the end', () => {
  const e = (o: Partial<OpenQuestion>): OpenQuestion => ({ ...open({ files: ['src/a.ts'] }), id: 'Q-1', answer: '', ...o });
  const commit = { message: 'feat(a): b', error: null };
  it('a sensitive question without an answer means not ready for a PR; the others are temporary or left out', () => {
    const text = nextSteps(start(), 'p.md', [], commit, [e({ sensitive: 'access' }), e({ id: 'Q-2' }), e({ id: 'Q-3', now: 'left out' })]);
    expect(text).toMatch(/^NOT READY FOR A PR\.[^\n]*\n- Q-1 .*src\/a\.ts/);
    expect(text).toMatch(/Temporary, until you answer:\n- Q-2/);
    expect(text).toMatch(/Left out, until you answer:\n- Q-3/);
    expect(renderReport(start(), [e({})])).toContain('### Open questions');
    expect(nextSteps(start(), 'p.md', [], commit)).not.toContain('NOT READY');
  });

  it('stats count the questions and the postponed ones', async () => {
    const { state, done } = run({ agents: asks(waits('One?'), question('Two?')), replies: [{ later: true }, 'x'], later: 'recommendation' });
    await done;
    expect(renderStats(state)).toContain('Questions in the debate: 2, postponed 1.');
  });
});

it('git sees no change from reading an empty list', () => {
  const root = tempRepo();
  openQuestions(root);
  expect(git(root, 'status', '--porcelain').stdout).toBe('');
});
