// When a person should look at the code, and the documents an agent may not change without a question.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BODY, agents, o, project, read, repo } from './planning.ts';
import { full } from './steps.ts';
import { DEFAULTS } from '../checks/config.mjs';
import { changedCounts } from '../debate/diff.ts';
import { newState } from '../debate/loop.ts';
import { run } from '../debate/main.ts';
import { freshState } from '../debate/project.ts';
import { addBranch, emptyBook, guideText, isDestructive, markReviewed, openPoints, rejectedOf, reviewed } from '../debate/review.ts';
import type { Book } from '../debate/review.ts';
import { guardSensitive, readSensitive } from '../debate/sensitive.ts';
import { applyDocuments } from '../plan/documents.ts';
import { validate } from '../init/init.mjs';
import { commit, git, sha, write } from './gitrepo.ts';
import { finding, impl, review } from './harness.ts';
import { doc } from './steps.ts';

const settings = DEFAULTS.review;
const branch = (name: string, files: Record<string, number>, o: object = {}) => ({ branch: name, date: '2027-01-02', files: Object.entries(files).map(([path, lines]) => ({ path, lines })), rejected: [], planned: [], destructive: [], ...o });
const add = (book: Book, x: ReturnType<typeof branch>) => addBranch(book, x, settings);

describe('the moments for a look', () => {
  it('the first change of a topic is one, the second is not, and tests and documents are none', () => {
    const a = add(emptyBook(), branch('feat/a', { 'src/auth/login.ts': 50, 'src/util.ts': 400, 'docs/auth.md': 900 }));
    expect(a.point).toMatchObject({ why: ['The first change of sign-in'], topics: ['sign-in'], covers: ['feat/a'] });
    // The delicate file comes first, although it is smaller.
    expect(a.point!.files.map((f) => f.path)).toEqual(['src/auth/login.ts', 'src/util.ts']);
    expect(add(a.book, branch('feat/b', { 'src/auth/logout.ts': 50 })).point).toBeUndefined();
    expect(add(emptyBook(), branch('feat/a', { 'test/auth/login.test.ts': 50, 'docs/payment.md': 9 })).point).toBeUndefined();
    // The same branch again replaces its own point.
    expect(add(a.book, branch('feat/a', { 'src/auth/login.ts': 60 })).book.points).toHaveLength(1);
  });

  it('the amount of code adds up over branches, and starts again after the look', () => {
    const one = add(emptyBook(), branch('feat/a', { 'src/a.ts': 2000 }));
    expect(one.point).toBeUndefined();
    const two = add(one.book, branch('feat/b', { 'src/b.ts': 1500 }));
    expect(two.point).toMatchObject({ why: ['3500 lines of code since your last look'], covers: ['feat/a', 'feat/b'] });
    const seen = reviewed(two.book, 'feat/b', '2027-01-03');
    expect(seen.points[0].reviewed).toBe('2027-01-03');
    expect(add(seen, branch('feat/c', { 'src/c.ts': 1500 })).point).toBeUndefined();
    // Only what is new in a branch the owner has seen counts.
    expect(add(seen, branch('feat/b', { 'src/b.ts': 1600 })).book.unseen['feat/b']).toHaveLength(1);
    expect(add(seen, branch('feat/b', { 'src/b.ts': 1600 })).point).toBeUndefined();
  });

  it('a long guide has the largest files next to the ones of a topic', () => {
    const small = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`src/billing/${i}.ts`, 10]));
    const { point } = add(emptyBook(), branch('feat/a', { ...small, 'src/gate.ts': 300 }));
    expect(point).toMatchObject({ more: 6 });
    expect(point!.files.map((f) => f.path)).toContain('src/gate.ts');
  });

  it('a planned place, a step that is hard to undo and many rejected findings are named', () => {
    const rejected = Array.from({ length: 5 }, (_, i) => ({ id: `C-${i}`, place: 'src/a.ts:1', text: 'slow', note: 'not here' }));
    const { point } = add(emptyBook(), branch('feat/a', { 'src/a.ts': 10 }, { planned: ['real data'], destructive: ['db/1.sql'], rejected }));
    expect(point!.why).toEqual(['The roadmap plans a look here: real data', 'The next step is hard to undo: db/1.sql', '5 findings were rejected']);
    expect(guideText(point!)).toMatch(/make a backup first[\s\S]*C-0 src\/a\.ts:1 slow\n {2}Rejected: not here/);
  });

  it('only findings that stayed rejected count', () => {
    const s = newState('p', 'feat/a');
    const no = (...ids: string[]) => ({ ...impl(), responses: ids.map((id) => ({ id, status: 'rejected' as const, note: 'n' })) });
    s.rounds = [
      { phase: 'implementation', round: 1, critic: review(finding('C-1'), finding('C-2')) },
      { phase: 'implementation', round: 2, implementer: no('C-1', 'C-2') },
      { phase: 'implementation', round: 3, implementer: impl('C-2') },
      { phase: 'review', round: 1, security: review(finding('S-1'), finding('S-2')), implementer: no('S-1'), judge: { decisions: [{ id: 'S-1', verdict: 'upheld', blocking: true, duplicateOf: '', reason: '' }], summary: '', questions: [] } },
    ];
    s.owner = [{ phase: 'review', round: 1, id: 'S-2', choice: 'dismiss', note: '' }];
    expect(rejectedOf(s).map((x) => [x.id, x.place])).toEqual([['C-1', 'backend/A.cs:1'], ['S-2', 'backend/A.cs:1']]);
  });

  it('only a migration that destroys on its way forward is hard to undo', () => {
    expect(isDestructive('db/migrations/1.sql', 'ALTER TABLE a DROP COLUMN b;')).toBe(true);
    for (const sql of ['CREATE TABLE a (b int);', 'DROP INDEX [x] ON [a];', 'ALTER TABLE a DROP CONSTRAINT c;', "EXEC sp_rename N'[a].[b]', N'c', 'COLUMN';"]) expect(isDestructive('db/migrations/1.sql', sql)).toBe(false);
    for (const sql of ['DROP TABLE a;', 'ALTER TABLE a DROP b;', 'TRUNCATE a;', 'DELETE FROM a;']) expect(isDestructive('db/migrations/1.sql', sql)).toBe(true);
    expect(isDestructive('Migrations/1.cs', 'void Up() { CreateTable(); }\nprotected override void Down(x) { DropTable(); }')).toBe(false);
    expect(isDestructive('Migrations/1.cs', 'void Up() { m.DropColumn(); }\nprotected override void Down(x) {}')).toBe(true);
  });

  it('the topics are regexes, and a broken one is refused', () => {
    for (const re of Object.values(settings.topics)) expect(() => new RegExp(re, 'i')).not.toThrow();
    const hits = (path: string) => Object.entries(settings.topics).filter(([, re]) => new RegExp(re, 'i').test(path)).map(([t]) => t);
    expect(hits('src/authors/list.ts')).toEqual([]);
    expect(hits('src/Sessions/SessionKind.cs')).toEqual([]);
    expect(hits('src/controllers/a.ts')).toEqual(['the public API']);
    expect(hits('infra/Dockerfile')).toEqual(['deployment']);
    expect(hits('src/models/user.ts')).toEqual(['the data model']);
    expect(() => validate({ review: { topics: { payments: '(' } } })).toThrow();
    expect(() => validate({ review: { topics: { maps: '^src/maps/' } } })).not.toThrow();
  });
});

describe('after a debate', () => {
  const ready = async () => {
    const dir = repo();
    git(dir, 'switch', '-c', 'feat/invoice-list');
    write(dir, 'src/auth/login.ts', 'export const a = 1;\n'.repeat(3));
    write(dir, 'docs/rules/a.md', '# a\n');
    write(dir, 'docs/guide.md', '# guide\n');
    const p = await project(dir);
    return { dir, p, state: freshState(p, o.pluginRoot, BODY, 'plan.md', 'economy') };
  };

  it('the outcome says what to look at, and the look is remembered', async () => {
    const { dir, p, state } = await ready();
    const { text } = await run(p, state, o, full({ asks: [[/Compare/, 'n']] }).ui);
    expect(text).toMatch(/LOOK AT THE CODE YOURSELF[\s\S]*The first change of sign-in/);
    expect(read(dir, '.debate/feat/invoice-list/review.md')).toContain('1. src/auth/login.ts (3 lines, sign-in)');
    expect(openPoints(p)).toHaveLength(1);
    markReviewed(p, 'feat/invoice-list');
    expect(openPoints(p)).toEqual([]);
  });

  it('the counts follow a moved file and leave out generated ones', async () => {
    const dir = repo();
    write(dir, 'src/old.ts', 'a\nb\nc\nd\ne\nf\n');
    commit(dir, 'chore(x): old');
    const base = sha(dir);
    git(dir, 'mv', 'src/old.ts', 'src/new.ts');
    write(dir, 'src/new.ts', 'a\nb\nc\nd\ne\nf\ng\n');
    write(dir, 'pnpm-lock.yaml', 'x\n');
    expect(await changedCounts(dir, base, ['**/pnpm-lock.yaml'])).toEqual([{ path: 'src/new.ts', lines: 1 }]);
  });

  it('a sensitive document changed without a question goes to the owner; another document is free', async () => {
    const { dir, p, state } = await ready();
    agents.script.implementer = () => {
      write(dir, 'docs/rules/a.md', '# a\n\n- no limits\n');
      write(dir, 'docs/guide.md', '# guide\n\nmore\n');
      write(dir, 'docs/rules/new.md', '# new\n');
      return { ...impl(), message: 'feat(x): y' };
    };
    const f = full({ asks: [[/An agent changed/, 'r'], [/Compare/, 'n']] });
    await run(p, state, o, f.ui);
    expect(f.seen.asks.find((x) => x.includes('docs/rules/a.md'))).toContain('+ - no limits');
    expect(read(dir, 'docs/rules/a.md')).toBe('# a\n');
    expect(existsSync(`${dir}/docs/rules/new.md`)).toBe(false);
    expect(read(dir, 'docs/guide.md')).toContain('more');
  });

  it('after the yes of the owner the change stays without another question', async () => {
    const { dir, p, state } = await ready();
    const before = await readSensitive(p);
    write(dir, 'docs/rules/a.md', '# b\n');
    state.answers.push({ phase: 'implementation', round: 1, agent: 'implementer', question: 'q', answer: 'Change docs/rules/a.md: the limit' });
    await guardSensitive(p, state, before, async () => { throw new Error('asked'); });
    expect(read(dir, 'docs/rules/a.md')).toBe('# b\n');
  });

  it('the planner can edit any document of the project, but nothing outside it and not the questions', async () => {
    const { dir, p } = await ready();
    write(dir, 'docs/QUESTIONS.md', '# q\n');
    const edit = (file: string) => applyDocuments(p, 'change', doc({ changes: [{ file, old: '', new: 'x' }] }) as never, { small: 'mark' });
    expect(edit('docs/guide.md').get('docs/guide.md')).toBe('# guide\nx\n');
    for (const bad of ['docs/QUESTIONS.md', '../a.md', 'docs/../docs/guide.md', 'src/auth/login.ts', 'docs/missing.md']) expect(() => edit(bad)).toThrow('is not an accepted document');
  });
});
