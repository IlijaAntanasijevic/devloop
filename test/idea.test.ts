// A change of the idea, and the skills after a debate, in real folders: only the agents and the owner are scripted.
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BODY, agent, agents, keys, none, o, project, read, repo } from './planning.ts';
import { T, begin, doc, folder, full, prompts, skillText, steps } from './steps.ts';
import type { Ask, Who } from './steps.ts';
import { run } from '../debate/main.ts';
import { freshState, projectSkills } from '../debate/project.ts';
import { addQuestion, openQuestions } from '../plan/questions.ts';
import { caseFiles, testResult } from '../plan/skills.ts';
import { changeIdea } from '../plan/start.ts';
import { commit, git, write } from './gitrepo.ts';
import { impl, review } from './harness.ts';

describe('a change of the idea', () => {
  const done = async () => {
    const dir = folder();
    steps(dir);
    await begin(dir);
    agents.calls = [];
    return dir;
  };
  const AFFECTED = { text: '- docs/rules/bookings.md: staff book too', built: [] as string[], ...none };
  const change = (x: object = {}) => ({ ...doc({ changes: [{ file: 'docs/rules/bookings.md', old: 'One guest per booking.', new: 'Staff can book for a guest.' }] }), closes: [], code: [], sensitive: false, ...x });
  const row = (b: string) => ({ file: 'ROADMAP.md', old: '| `feat/booking-list` | List |', new: `| \`feat/booking-list\` | List |\n| \`${b}\` | Staff |` });
  const CHANGE: Ask[] = [[/What changes in the idea/, 'w'], [/What else/, 'n']];
  const go = async (dir: string, who: Who = {}) => {
    const f = full({ texts: ['Staff can book too.'], ...who, asks: [...(who.asks ?? []), ...CHANGE] });
    return { result: await changeIdea(await project(dir), o, f.ui), ...f };
  };
  const built = (dir: string, b: string, phase = 'done') => write(dir, `.debate/${b}/state.json`, JSON.stringify({ ...STATE(b), phase }));
  const STATE = (b: string) => ({ ...freshStateOf(b), rounds: [] });
  const freshStateOf = (b: string) => ({ plan: BODY, project: '', maxRounds: 3, budgetStepUsd: 30, profile: 'max', agents: { implementer: agent, critic: agent, 'reviewer-security': agent, 'reviewer-arch': agent, judge: agent, command: agent }, branch: b, planPath: `docs/plans/${b}.md`, phase: 'done', round: 1, sessions: {}, calls: [], owner: [], answers: [], nextBudgetAskUsd: 30 });

  it('first what it touches, then the edits, then one look by docs-critic; nothing else changes', async () => {
    const dir = await done();
    Object.assign(agents.script, { [T.affected]: AFFECTED, [T.edits]: change({ files: [{ path: 'docs/rules/staff.md', text: '# staff\n\n- Staff sign in.' }], changes: [...change().changes, row('feat/staff-booking'), { file: 'CLAUDE.md', old: '# Bookings', new: '# Bookings for guests and staff' }] }) });
    const { result, seen } = await go(dir);
    expect(keys()).toEqual([T.affected, T.edits, T.critic]);
    expect(seen.texts[0]).toContain('staff book too');
    expect(seen.texts[1]).toMatch(/- - One guest per booking\.\n\+ - Staff can book for a guest\./);
    expect(prompts(T.edits)[0]).toContain('staff book too');
    const changed = git(dir, 'status', '--porcelain', '-uall').stdout.trim().split('\n').map((l) => l.trim().split(' ').at(-1)).sort();
    expect(changed).toEqual(['CLAUDE.md', 'ROADMAP.md', 'docs/RULES.md', 'docs/rules/bookings.md', 'docs/rules/staff.md']);
    expect(result.text).toContain('New in ROADMAP.md: feat/staff-booking');
    expect((await project(dir)).changing).toBe(false);
  });

  it('a stop keeps the answers: going on asks neither about the change nor about what it touches', async () => {
    const dir = await done();
    Object.assign(agents.script, { [T.affected]: AFFECTED, [T.edits]: change() });
    await go(dir, { confirms: [true, null] });
    expect((await project(dir)).changing).toBe(true);
    expect(read(dir, 'docs/rules/bookings.md')).toContain('One guest');
    const again = full({});
    expect((await changeIdea(await project(dir), o, again.ui)).code).toBe(0);
    expect(keys()).toEqual([T.affected, T.edits, T.critic]);
    expect(read(dir, 'docs/rules/bookings.md')).toContain('Staff can book');
  });

  it('for a merged branch the roadmap needs a new one, and its own row stays', async () => {
    const dir = await done();
    built(dir, 'feat/booking-list');
    const gone = { file: 'ROADMAP.md', old: '| `feat/booking-list` | List |\n', new: '' };
    Object.assign(agents.script, { [T.affected]: { ...AFFECTED, built: ['feat/booking-list'] }, [T.edits]: change(), [T.correct]: (_: unknown, n: number) => (n ? change({ changes: [...change().changes, row('feat/staff-booking')] }) : change({ changes: [gone] })) });
    const { result } = await go(dir, { asks: [[/Is that branch merged/, 'm']] });
    expect(prompts(T.affected)[0]).toContain('built on this computer: `feat/booking-list`');
    expect(prompts(T.correct)[0]).toContain('needs a new branch');
    expect(prompts(T.correct)[1]).toContain('its row stays');
    expect(result.text).toContain('feat/staff-booking');
  });

  it('a built branch that is not merged gets a short debate, and only on that branch', async () => {
    const dir = await done();
    const b = 'feat/booking-list';
    built(dir, b);
    write(dir, `docs/plans/${b}.md`, `# ${b}\n\n${BODY}\n`);
    Object.assign(agents.script, { [T.affected]: { ...AFFECTED, built: [b] }, [T.edits]: change({ changes: [...change().changes, { file: `docs/plans/${b}.md`, old: '- a', new: '- staff can book' }], code: ['The form takes a guest.'], sensitive: true }), implementer: (req: { schema: object }) => (JSON.stringify(req.schema).includes('"message"') ? { message: 'feat(booking): let staff book', ...none } : impl()), critic: review(), 'reviewer-security': review() });
    const wrong = await go(dir, { asks: [[/Is that branch merged/, 'o']] });
    expect(wrong.result.text).toContain(`git switch ${b}`);
    git(dir, 'switch', '-c', b);
    write(dir, 'tools/verify.sh', 'true\n');
    agents.calls = [];
    const { result } = await go(dir, { asks: [[/Is that branch merged/, 'o'], [/Compare the skills/, 'n']] });
    expect(result.code).toBe(0);
    expect(agents.calls.map((c) => c.req.agent).filter((a) => a !== 'planner')).toEqual(['docs-critic', 'implementer', 'critic', 'reviewer-security', 'implementer']);
    const first = agents.calls.find((c) => c.req.agent === 'implementer')!.req.prompt;
    expect(first).toMatch(/changed the idea behind it[\s\S]*- staff can book[\s\S]*The form takes a guest\./);
    expect(first).not.toContain("names the question's ID");
  });

  it('an open question that the change settles is closed, unless code rests on it', async () => {
    const dir = await done();
    const open = { question: 'Who pays?', options: [], branch: 'project', blocks: false, why: '', sensitive: '', now: 'A', needs: ['feat/booking-list'] };
    addQuestion(dir, open);
    write(dir, 'docs/BUSINESS.md', '# Business\n\nOpen: Q-1, see docs/QUESTIONS.md\n');
    write(dir, 'src/pay.ts', '// temporary: Q-1, see docs/QUESTIONS.md\n');
    const settled = change({ changes: [{ file: 'docs/BUSINESS.md', old: 'Open: Q-1, see docs/QUESTIONS.md', new: 'Nobody pays.' }], closes: ['Q-1'] });
    Object.assign(agents.script, { [T.affected]: AFFECTED, [T.edits]: settled, [T.correct]: change() });
    await go(dir);
    expect(prompts(T.correct)[0]).toContain('Code rests on Q-1');
    expect(openQuestions(dir)).toHaveLength(1);
    write(dir, 'src/pay.ts', '');
    await go(dir);
    expect(openQuestions(dir)).toEqual([]);
  });
});

describe('the skills after a debate', () => {
  const debated = async (inFirst: boolean, asks: Ask[]) => {
    const dir = repo();
    const name = `${basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-server`;
    write(dir, `.claude/skills/${name}/SKILL.md`, skillText(name));
    write(dir, '.claude/devloop.json', JSON.stringify({ verify: 'true', language: { documents: 'English', questions: 'English' }, skills: { byPath: [{ pattern: '^src/', skills: [name] }] } }));
    const b = inFirst ? 'feat/invoice-list' : 'feat/other-thing';
    write(dir, 'src/export/a.ts', 'export {};');
    commit(dir, 'chore(repo): skill');
    git(dir, 'switch', '-c', b);
    write(dir, 'src/export/a.ts', 'export const a = 1;');
    const p = await project(dir);
    expect(projectSkills(p)).toEqual([name]);
    const f = full({ asks });
    const result = await run(p, freshState(p, o.pluginRoot, `# ${b}\n\n${BODY}\n`, `docs/plans/${b}.md`, 'economy'), o, f.ui);
    return { dir, name, result, ...f };
  };

  it('are corrected after a yes; tests are offered with their number of runs', async () => {
    agents.script[T.update] = (req: { prompt: string }) => doc({ changes: [{ file: /`(\.claude\/skills\/[^`]+SKILL\.md)`/.exec(req.prompt)![1], old: 'NEVER skip the index', new: 'ALWAYS use the index' }] });
    const { dir, name, result, seen } = await debated(true, [[/Compare the skills/, 'y'], [/Test the skills too/, 'n']]);
    expect(result).toMatchObject({ code: 0, report: true });
    expect(result.text).toContain('The skills follow the code now');
    expect(read(dir, `.claude/skills/${name}/SKILL.md`)).toContain('ALWAYS use the index');
    expect(prompts(T.update)[0]).toContain('src/export/a.ts');
    expect(seen.asks.at(-1)).toMatch(/writes 2 tasks[\s\S]*: 4 runs/);
  });

  it('only a skill can change here, and it keeps a head that loads', async () => {
    const other = doc({ changes: [{ file: 'ROADMAP.md', old: '', new: 'x' }] });
    agents.script[T.update] = other;
    agents.script[T.correct] = (req: { prompt: string }, n: number) => (n ? doc() : doc({ changes: [{ file: /instance|These are: (\S+SKILL\.md)/.exec(req.prompt)![1], old: 'description: "Rules for the server"', new: 'description: Rules' }] }));
    const { result } = await debated(true, [[/Compare the skills/, 'y'], [/Test the skills too/, 'n']]);
    expect(prompts(T.correct)[0]).toContain('"ROADMAP.md" is not an accepted document');
    expect(prompts(T.correct)[1]).toContain('the text starts with');
    expect(result.text).toContain('fit the code');
  });

  it('are not mentioned outside the first phase of the roadmap', async () => {
    const { result } = await debated(false, []);
    expect(result.code).toBe(0);
  });

  it('a case for the tests has no path of this computer in git', () => {
    const x = { skill: 's', name: 'add-route', expected: 'One.\nTwo.', prompt: 'Add it.', graders: [{ name: 'Uses the index!', text: 'It uses the index.' }] };
    const files = caseFiles('evals', [x]);
    expect([...files.keys()]).toEqual(['evals/add-route/case.yaml', 'evals/add-route/prompt.md', 'evals/add-route/graders/01-uses-the-index-.md']);
    expect(files.get('evals/add-route/case.yaml')).toBe('schema_version: "1.1"\nname: add-route\nexpected_outcome: |\n  One.\n  Two.\n');
    const run = caseFiles('evals', [x], 'cp a b');
    expect(run.get('evals/add-route/case.yaml')).toContain('context:\n  scaffold_script: scaffold.sh\n');
    expect(run.get('evals/add-route/scaffold.sh')).toBe('#!/usr/bin/env bash\nset -euo pipefail\ncp a b\n');
  });

  it('a test run that did not start is an error and not a bad score', () => {
    const one = (score: number, scoreWithout: number, error?: string) => ({ arms: { with: [{ error }], without: [{}] }, aggregates: { score, scoreWithout } });
    const total = { costUsd: 1.5, partial: false, aggregates: { casesTotal: 2, casesPassed: 1 } };
    expect(testResult({ ...total, cases: [one(1, 0.5), one(0.5, 0)] }, 'r.json')).toBe('Tests of the skills: 1 of 2 tasks passed, score 0.75, without the skills 0.25, $1.50. Details: r.json');
    expect(testResult({ ...total, cases: [one(0, 0, 'scaffold failed (exit 3)'), one(1, 1)] }, 'r.json')).toContain('no result, because a run failed: scaffold failed (exit 3)');
  });
});
