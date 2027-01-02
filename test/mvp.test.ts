// A first version: the short debate and the rest of it, what waits for later, and going on from it.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agents, keys, none, o, project, read, repo } from './planning.ts';
import { T, begin, doc, folder, full, prompts, steps } from './steps.ts';
import type { Who } from './steps.ts';
import { newState, progress, runDebate, startFull } from '../debate/loop.ts';
import { canFinish, finishReview, run } from '../debate/main.ts';
import { freshState, isShortByDefault } from '../debate/project.ts';
import { renderReport } from '../debate/report.ts';
import { withLater, documentsSchema } from '../debate/schemas.ts';
import type { State } from '../debate/types.ts';
import { minimumProblem } from '../plan/documents.ts';
import { isShort, markShort } from '../plan/file.ts';
import { addNotNow, dropNotNow, goOver, goesOver, notNow, parseRoadmap, plannedReviews } from '../plan/roadmap.ts';
import { continueMvp, shortBranches } from '../plan/start.ts';
import { commit, git, write } from './gitrepo.ts';
import { finding, impl, makeDeps, named, ok, review } from './harness.ts';
import type { Opts } from './harness.ts';

const SEC = 'reviewer-security';
const debate = async (opts: Opts = {}, state: State = newState('PLAN', 'feat/x', { mvp: true })) => {
  const h = makeDeps(opts);
  return { ...h, state: await runDebate(state, ['src'], h.deps) };
};
const rejects = (...ids: string[]) => ok({ ...impl(), responses: ids.map((id) => ({ id, status: 'rejected', note: 'not a problem' })) });

describe('the short debate', () => {
  // The first call of the implementer only asks.
  it('has the implementer, verify, the critic and the security reviewer, and nothing else', async () => {
    const start = newState('PLAN', 'feat/x', { mvp: true });
    expect(start.maxRounds).toBe(2);
    expect(progress(start).remaining).toBe(4);
    const r = await debate({}, start);
    expect(r.events).toEqual(['call:implementer', 'call:implementer', 'verify', 'call:critic', `call:${SEC}`]);
    expect(r.state.phase).toBe('done');
    expect(renderReport(r.state)).toContain('Short debate of an MVP');
  });

  it('a rejected finding goes back to the same reviewer, and after round 2 to the owner', async () => {
    const script: Opts = { agents: { [SEC]: () => ok(review(finding('S-1'))), implementer: (i) => (i ? rejects('S-1') : ok(impl())) } };
    const r = await debate({ ...script, asks: ['d'] });
    expect(named(r.calls, SEC)).toHaveLength(2);
    expect(named(r.calls, SEC)[1].prompt).toMatch(/the author responded to your findings[\s\S]*not a problem/);
    expect(r.questions[0].question).toContain('unresolved finding S-1');
    expect(r.state.phase).toBe('done');
    expect((await debate({ ...script, asks: ['s'] })).state.phase).toBe('stopped');
  });

  it('does not end while verify is red', async () => {
    const r = await debate({ agents: { [SEC]: (i) => ok(review(...(i ? [] : [finding('S-1', false)]))) }, verify: [true, false, true] });
    expect(r.events.filter((e) => e === 'verify')).toHaveLength(3);
    expect(named(r.calls, 'implementer').at(-1)!.prompt).toContain('Verify is red');
    expect(r.state.phase).toBe('done');
  });

  it('the rest runs later: the other reviewer, both commands, and the security reviewer only after a change', async () => {
    const { state } = await debate();
    const r = await debate({}, startFull(structuredClone(state), 3));
    expect(r.calls.map((c) => c.key)).toEqual(['reviewer-arch', '/code-review', '/security-review', 'implementer']);
    expect(r.state).toMatchObject({ phase: 'done', mvp: undefined });
    const found = await debate({ agents: { 'reviewer-arch': (i) => ok(review(...(i ? [] : [finding('A-1')]))), judge: (i) => ok({ decisions: i ? [] : [{ id: 'A-1', verdict: 'upheld', blocking: true, duplicateOf: '', reason: 'r' }], summary: '', questions: [] }) } }, startFull(structuredClone(state), 3));
    expect(named(found.calls, SEC)).toHaveLength(1);
    expect(named(found.calls, 'reviewer-arch')[0].prompt).toContain('Review phase, round 1');
  });
});

const item = (what: string, o: object = {}) => ({ what, why: 'One user.', back: 'before the first customer', area: 'none of these', inEnglish: what, ...o });

describe('what waits', () => {
  it('the minimum is refused by its mark and by its words, in any language', () => {
    for (const x of ['Login', 'Sign-in with a code', 'User permissions', 'Secrets in a vault', 'Unit tests', 'Tenant isolation', 'The CI build']) expect(minimumProblem(item(x))).toContain('cannot wait');
    expect(minimumProblem(item('Prijava', { inEnglish: 'Sign in' }))).toContain('cannot wait');
    expect(minimumProblem(item('Something', { area: 'secrets' }))).toContain('cannot wait');
    for (const x of ['Audit log', 'PDF export', 'Dark mode', 'The latest bookings on the home page', 'Email reminders']) expect(minimumProblem(item(x))).toBeNull();
  });

  it('the section of the roadmap takes items, gives them back, and is no phase', () => {
    const base = '# R\n\n## One\n\n| `feat/a-b` | x |\n\n- Review after `feat/a-b`: real data\n';
    const text = addNotNow(addNotNow(base, [item('Audit log')]), [item('Audit log'), item('Export')]);
    expect(notNow(text)).toEqual([{ what: 'Audit log', why: 'One user.', back: 'before the first customer' }, { what: 'Export', why: 'One user.', back: 'before the first customer' }]);
    expect(parseRoadmap(text, () => true).flatMap((x) => x.branches)).toEqual(['feat/a-b']);
    expect(plannedReviews(text)).toEqual([{ phase: 'One', branch: 'feat/a-b', why: 'real data' }]);
    expect(dropNotNow(text, ['Audit log', 'Export'])).toBe(base);
  });

  it('the line in a plan goes in and out without a trace, and a row names what it goes over', () => {
    const plan = '# feat/a-b\n\nPlanned on: 123\n\n## Rules\n';
    for (const text of [plan, '# feat/a-b\n\n## Rules\n', '## Rules\n']) {
      expect(isShort(markShort(text, true))).toBe(true);
      expect(markShort(markShort(text, true), false)).toBe(text);
    }
    expect(goesOver(`- \`chore/x-y\`: ${goOver(['feat/a-b', 'feat/c-d'])}`, 'chore/x-y')).toEqual(['feat/a-b', 'feat/c-d']);
    expect(goesOver('- `chore/x-y`: after `feat/a-b`', 'chore/x-y')).toEqual([]);
  });

  const MVP: Who = { asks: [[/first version/, 'y']] };
  const rules = (later: object[], text = '- One guest per booking.') => ({ ...doc({ files: { 'docs/rules/bookings.md': `# bookings\n\n${text}` } }), later });
  const noLater = (d: object) => ({ ...d, later: [] });
  const mvpSteps = (dir: string, extra: Record<string, unknown>) =>
    steps(dir, {
      'planner: the architecture': noLater(doc({ files: { 'docs/ARCHITECTURE.md': '# Architecture' } })),
      'planner: protections and privacy': noLater(doc({ files: { 'docs/SECURITY.md': '# Protections' } })),
      'planner: the roadmap': { ...doc({ files: { 'ROADMAP.md': '# Roadmap\n\n## Base\n\n| `feat/booking-list` | List |\n' } }), later: [item('Email reminders')] },
      ...extra,
    });

  it('is chosen before the document is read; what stays in goes back to the planner, and the minimum never gets to the owner', async () => {
    const dir = folder();
    mvpSteps(dir, {
      'planner: the rules by area': rules([item('Login')]),
      [T.correct]: rules([item('Audit log'), item('Waiting list')]),
      'planner: what stays in the product': rules([item('Audit log')], '- A full day has a waiting list.'),
    });
    const { result, lists, seen } = await begin(dir, { ...MVP, picks: [[0], [0], [0]] });
    expect(result.code).toBe(0);
    expect(agents.calls.find((c) => c.key === 'planner: the rules by area')!.req.schema).toEqual(withLater(documentsSchema));
    expect(prompts(T.correct)[0]).toContain('"Login" touches the minimum');
    expect(lists[0]).toEqual(['The rules, by area: what can wait?', 'Audit log', 'Waiting list']);
    expect(prompts('planner: what stays in the product')[0]).toContain('- Waiting list');
    expect(seen.texts.find((t) => t.startsWith('The rules'))).toContain('- Audit log: One user. Back when: before the first customer');
    expect(read(dir, 'docs/rules/bookings.md')).toContain('waiting list');
    expect(notNow(read(dir, 'ROADMAP.md')).map((x) => x.what)).toEqual(['Audit log', 'Email reminders']);
    expect(prompts('planner: the roadmap')[0]).toContain('- Audit log: One user.');
    expect(prompts(T.critic)[0]).toContain('- Email reminders: One user.');
    expect(JSON.parse(read(dir, '.claude/devloop.json')).mvp).toBe(true);
    expect((await project(dir)).cfg.mvp).toBe(true);
  });

  it('without an MVP nothing is proposed', async () => {
    const dir = folder();
    steps(dir);
    await begin(dir);
    expect(JSON.stringify(agents.calls.find((c) => c.key === 'planner: the rules by area')!.req.schema)).not.toContain('"later"');
    expect(JSON.parse(read(dir, '.claude/devloop.json')).mvp).toBeUndefined();
  });
});

describe('going on from the first version', () => {
  const CONFIG = { verify: 'true', mvp: true, language: { documents: 'English', questions: 'English' } };
  const BODY = '## Rules\n\n- r\n\n## Acceptance criteria\n\n- a\n\n## Paths\n\n- src\n';
  const plan = (b: string) => `docs/plans/${b}.md`;
  const built = async () => {
    const dir = repo(CONFIG);
    git(dir, 'switch', '-c', 'feat/invoice-list');
    write(dir, plan('feat/invoice-list'), `# feat/invoice-list\n\nPlanned on: 1\n\n${BODY}`);
    write(dir, 'src/a.ts', 'export const a = 1;\n');
    const p = await project(dir);
    const f = full({ asks: [[/Compare/, 'n']] });
    const result = await run(p, freshState(p, o.pluginRoot, read(dir, plan('feat/invoice-list')), plan('feat/invoice-list'), 'economy'), o, f.ui);
    return { dir, result };
  };

  it('a short debate leaves its line in the plan, and its rest runs from the first screen, also without the saved debate', async () => {
    for (const elsewhere of [false, true]) {
      const { dir, result } = await built();
      expect(result.code).toBe(0);
      expect(isShort(read(dir, plan('feat/invoice-list')))).toBe(true);
      if (elsewhere) git(dir, 'clean', '-fdxq', '.debate');
      agents.calls = [];
      const p = await project(dir);
      expect(canFinish(p)).toBe(true);
      expect((await finishReview(p, o, full({ asks: [[/Compare/, 'n']] }).ui)).code).toBe(0);
      expect(agents.calls.map((c) => c.req.name)).toEqual(expect.arrayContaining(['reviewer-arch', '/code-review', '/security-review']));
      expect(agents.calls.map((c) => c.req.name)).not.toContain(SEC);
      expect(isShort(read(dir, plan('feat/invoice-list')))).toBe(false);
      expect(canFinish(await project(dir))).toBe(false);
    }
  });

  const merged = async () => {
    const dir = repo(CONFIG);
    write(dir, 'docs/BUSINESS.md', '# Business\n');
    write(dir, plan('feat/invoice-list'), markShort(`# feat/invoice-list\n\nPlanned on: 1\n\n${BODY}`, true));
    write(dir, 'ROADMAP.md', addNotNow(read(dir, 'ROADMAP.md'), [item('Audit log'), item('Export')]));
    commit(dir, 'feat(x): merged');
    return dir;
  };

  it('merged code gets a branch with a full debate, the next debates are full, and the line goes away at its end', async () => {
    const dir = await merged();
    expect(shortBranches(await project(dir))).toEqual(['feat/invoice-list']);
    const { ui } = full({ picks: [[]], asks: [[/had the short debate/, 'y'], [/How do the next debates run/, 's']] });
    expect((await continueMvp(await project(dir), o, ui)).text).toContain('chore/review-mvp-code');
    expect(read(dir, 'ROADMAP.md')).toContain('- `chore/review-mvp-code`: Go over the code of `feat/invoice-list`');
    expect(shortBranches(await project(dir))).toEqual([]);
    git(dir, 'switch', '-c', 'chore/review-mvp-code');
    write(dir, 'src/a.ts', 'export const b = 1;\n');
    const p = await project(dir);
    expect(isShortByDefault(p)).toBe(false);
    await run(p, freshState(p, o.pluginRoot, BODY, 'plan.md', 'economy'), o, full({ asks: [[/Compare/, 'n']] }).ui);
    expect(isShort(read(dir, plan('feat/invoice-list')))).toBe(false);
    const next = full({ picks: [[]], asks: [[/How do the next debates run/, 'f']] });
    await continueMvp(await project(dir), o, next.ui);
    expect((await project(dir)).cfg.mvp).toBe(false);
  });

  it('what comes back goes through a change of the idea, and leaves the list', async () => {
    const dir = await merged();
    agents.script[T.affected] = { text: '- ROADMAP.md: a branch for the audit log', built: [], ...none };
    agents.script[T.edits] = { ...doc({ changes: [{ file: 'ROADMAP.md', old: '| `feat/invoice-export` | Export |', new: '| `feat/invoice-export` | Export |\n| `feat/audit-log` | Log |' }] }), closes: [], code: [], sensitive: false };
    agents.script[T.critic] = none;
    const { ui } = full({ picks: [[0]], asks: [[/had the short debate/, 'n'], [/How do the next/, 's'], [/What else/, 'n']] });
    const result = await continueMvp(await project(dir), o, ui);
    expect(result.text).toContain('feat/audit-log');
    expect(prompts(T.edits)[0]).toMatch(/Back from the list[\s\S]*- Audit log/);
    expect(notNow(read(dir, 'ROADMAP.md')).map((x) => x.what)).toEqual(['Export']);
    expect(keys()).toContain(T.critic);
    expect(existsSync(`${dir}/.debate`)).toBe(true);
  });
});
