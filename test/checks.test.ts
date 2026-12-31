import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkWorkflow } from '../checks/actions-pinned.mjs';
import { checkBranch, checkSubject } from '../checks/commits.mjs';
import { DEFAULTS, loadConfig } from '../checks/config.mjs';
import { findContract } from '../checks/migrations.mjs';
import { cleanEnv, commit, git, gitEnv, sha, tempRepo, write } from './gitrepo.ts';

const script = (name: string) => fileURLToPath(new URL(`../checks/${name}`, import.meta.url));
const tempDir = (prefix: string) => realpathSync(mkdtempSync(join(tmpdir(), prefix)));
const GIT = DEFAULTS.git;

describe('config.mjs', () => {
  it('stops on a Node without import.meta.main instead of passing every check', () => {
    const dir = tempDir('old-node-');
    for (const f of ['config.mjs', 'commits.mjs']) write(dir, f, readFileSync(script(f), 'utf8').replaceAll('import.meta.main', 'undefined'));
    const r = spawnSync('node', [join(dir, 'commits.mjs'), '--branch', 'bad'], { cwd: dir, encoding: 'utf8', env: cleanEnv });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('needs Node 24.2 or newer');
  });

  it('without .claude/devloop.json gives the defaults', () => {
    expect(loadConfig(tempDir('cfg-'))).toEqual(DEFAULTS);
  });

  it('merges objects key by key; arrays and values replace the default', () => {
    const dir = tempDir('cfg-');
    write(dir, '.claude/devloop.json', JSON.stringify({ mainBranch: 'develop', debate: { maxRounds: 5, profiles: { max: { judge: { effort: 'xhigh' } } } }, git: { commitTypes: ['feat'] } }));
    const c = loadConfig(dir);
    expect(c.mainBranch).toBe('develop');
    expect(c.debate).toMatchObject({ maxRounds: 5, budgetStepUsd: 30, profiles: { max: { judge: { model: 'opus', effort: 'xhigh' }, critic: { effort: 'xhigh' } } } });
    expect(c.git).toEqual({ ...DEFAULTS.git, commitTypes: ['feat'] });
    expect(DEFAULTS.mainBranch).toBe('main');
  });

  it('a broken file throws instead of falling back to the defaults', () => {
    const dir = tempDir('cfg-');
    write(dir, '.claude/devloop.json', '{ nope');
    expect(() => loadConfig(dir)).toThrow('devloop.json');
  });

  it('the CLI prints one value for the git hooks', () => {
    const dir = tempDir('cfg-');
    const cli = (...args: string[]) => spawnSync('node', [script('config.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: cleanEnv });
    expect(cli('mainBranch').stdout).toBe('main\n');
    write(dir, '.claude/devloop.json', JSON.stringify({ mainBranch: 'develop' }));
    expect(cli('mainBranch').stdout).toBe('develop\n');
    expect(cli('debate.maxRounds').stdout).toBe('3\n');
    expect(cli().status).toBe(1);
  });

  it('CLAUDE_PROJECT_DIR picks the project', () => {
    const dir = tempDir('cfg-');
    write(dir, '.claude/devloop.json', JSON.stringify({ mainBranch: 'trunk' }));
    const r = spawnSync('node', [script('config.mjs'), 'mainBranch'], { cwd: tmpdir(), encoding: 'utf8', env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir } });
    expect(r.stdout).toBe('trunk\n');
  });
});

describe('commits.mjs checkSubject', () => {
  it.each([
    'feat(guests): add table', 'fix(api): x', 'chore(deps): bump vitest', 'docs(adr): x', 'refactor(a-b): x', 'test(x1): x',
    'perf(db): x', 'build(ci): x', 'ci(actions): x', 'revert(guests): x', 'feat(guests)!: breaking',
  ])('accepts %s', (s) => expect(checkSubject(s, GIT)).toBeNull());

  it.each([
    ['missing scope', 'feat: add table'],
    ['empty scope', 'feat(): add table'],
    ['uppercase type', 'Feat(guests): add table'],
    ['uppercase scope', 'feat(Guests): add table'],
    ['unknown type', 'feature(guests): add table'],
    ['no space after colon', 'feat(guests):add'],
    ['empty description', 'feat(guests): '],
    ['bang before scope', 'feat!(guests): x'],
    ['plain text', 'add table'],
    ['empty', ''],
  ])('rejects %s', (_n, s) => expect(checkSubject(s, GIT)).toEqual(expect.any(String)));

  it.each(['feat(guests): caf\u00e9 table', 'fix(api): \u010d', 'fix(api): \u0434\u0430'])('rejects letters outside a-z: %s', (s) => {
    expect(checkSubject(s, GIT)).toContain('in English');
  });

  it.each(['fix(api): use a → b', 'docs(adr): "quotes" & 100%', 'feat(api): Add GET /x (v2)'])('accepts other characters: %s', (s) => {
    expect(checkSubject(s, GIT)).toBeNull();
  });

  it('takes the commit types from the config', () => {
    const git = { ...GIT, commitTypes: ['add', 'fix'] };
    expect(checkSubject('add(guests): x', git)).toBeNull();
    expect(checkSubject('feat(guests): x', git)).toContain('add, fix');
  });

  it('empty values leave the form of messages and branches to the project', () => {
    expect(checkSubject('Show <1m for short workouts', { ...GIT, commitTypes: [] })).toBeNull();
    expect(checkBranch('v3', { ...GIT, branch: '' })).toBeNull();
  });
});

describe('commits.mjs checkBranch', () => {
  it.each(['feat/guests-list', 'fix/login-redirect-loop', 'chore/ci-setup', 'feat/a1-b2', 'dependabot/npm_and_yarn/tools/debate/vitest-5.2.0', 'dependabot/github_actions/actions/checkout-7'])('accepts %s', (b) => {
    expect(checkBranch(b, GIT)).toBeNull();
  });

  it.each(['feat/guests', 'main', 'feat/Guests-list', 'feat/guests_list', 'docs/guests-list', 'feat/-x-y', 'feat/guests-', 'feat/a/b-c', 'dependabot/', 'x/feat/a-b'])('rejects %s', (b) => {
    expect(checkBranch(b, GIT)).toEqual(expect.any(String));
  });

  it('takes the branch pattern from the config', () => {
    expect(checkBranch('story/123', { ...GIT, branch: '^story/\\d+$' })).toBeNull();
    expect(checkBranch('feat/a-b', { ...GIT, branch: '^story/\\d+$' })).toContain('^story/');
  });
});

describe('commits.mjs --range in a temp repo', () => {
  const run = (dir: string, ...args: string[]) => spawnSync('node', [script('commits.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: gitEnv });

  it('reports bad commits, passes good ones and skips merge commits', () => {
    const dir = tempRepo('range-');
    commit(dir, 'chore(repo): init');
    const base = sha(dir);
    git(dir, 'checkout', '-q', '-b', 'feat/x-y');
    commit(dir, 'feat(guests): good one', 'a.txt');
    commit(dir, 'bad message', 'b.txt');
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'chore(repo): on main', 'c.txt');
    git(dir, 'merge', '-q', '--no-ff', 'feat/x-y', '-m', 'Merge branch feat/x-y');
    const head = sha(dir);

    const r = run(dir, '--range', `${base}..${head}`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"bad message"');
    expect(r.stderr).not.toContain('good one');
    expect(r.stderr).not.toContain('Merge branch');
    expect(r.stderr.trim().split('\n')).toHaveLength(1);
  });

  it('exits 0 when every non-merge commit is fine, even with a merge commit in the range', () => {
    const dir = tempRepo('range-ok-');
    commit(dir, 'chore(repo): init');
    const base = sha(dir);
    git(dir, 'checkout', '-q', '-b', 'feat/x-y');
    commit(dir, 'feat(guests): one', 'a.txt');
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'chore(repo): two', 'b.txt');
    git(dir, 'merge', '-q', '--no-ff', 'feat/x-y', '-m', 'Merge branch feat/x-y');
    expect(run(dir, '--range', `${base}..HEAD`).status).toBe(0);
  });

  it('--branch and a missing mode', () => {
    const dir = tempRepo('branch-');
    expect(run(dir, '--branch', 'feat/guests-list').status).toBe(0);
    expect(run(dir, '--branch', 'feat/guests').status).toBe(1);
    expect(run(dir).status).toBe(1);
  });

  it("reads the project's .claude/devloop.json", () => {
    const dir = tempRepo('branch-cfg-');
    write(dir, '.claude/devloop.json', JSON.stringify({ git: { branch: '^story/\\d+$' } }));
    expect(run(dir, '--branch', 'story/12').status).toBe(0);
    expect(run(dir, '--branch', 'feat/guests-list').status).toBe(1);
  });
});

describe('migrations.mjs findContract', () => {
  it.each([
    'DROP TABLE Guests;', 'drop table guests', 'DROP COLUMN Name', 'DROP INDEX IX_A ON T', 'ALTER TABLE T DROP CONSTRAINT FK_A',
    'DROP VIEW v', 'DROP PROCEDURE p', 'DROP FUNCTION f', 'DROP SCHEMA s', "EXEC sp_rename 'T.A', 'B'", 'ALTER TABLE T ALTER COLUMN A int NOT NULL',
    'TRUNCATE TABLE T', 'truncate  table T', '  DROP   TABLE IF EXISTS T',
    // Postgres and MySQL forms.
    'TRUNCATE sets;', 'TRUNCATE "sets" CASCADE;', 'ALTER TABLE sets DROP weight;', 'ALTER TABLE sets\n  ADD a int,\n  DROP IF EXISTS weight;',
    'DELETE FROM sets;', 'ALTER TABLE sets RENAME weight TO kg;', 'ALTER TABLE sets ALTER weight TYPE text;', 'ALTER TABLE sets DISABLE ROW LEVEL SECURITY;',
    'DROP TYPE mood;', 'DROP POLICY own_rows ON sets;', 'DROP MATERIALIZED VIEW v;', "SELECT '--'; DROP TABLE T", "EXECUTE 'DROP TABLE T'", '/*!50000 DROP TABLE T */',
  ])('flags %s', (sql) => expect(findContract(sql)).toHaveLength(1));

  it.each([
    'CREATE TABLE T (A int);', 'ALTER TABLE T ADD B int;', 'CREATE INDEX IX ON T(A);', 'INSERT INTO T VALUES (1);', 'SELECT dropdown FROM T;',
    '-- DROP TABLE T', '   -- DROP COLUMN A', '--DROP TABLE T', '',
    'SELECT 1; -- DROP TABLE T', "/* don't\n DROP TABLE T */ SELECT 1;", 'ALTER TABLE T ALTER a DROP NOT NULL;', 'ALTER TABLE T ALTER a DROP DEFAULT;',
    'CREATE TABLE T (a int REFERENCES U ON DELETE CASCADE);', 'GRANT SELECT, TRUNCATE ON T TO u;',
  ])('ignores %j', (sql) => expect(findContract(sql)).toEqual([]));

  it('returns line numbers and trimmed text', () => {
    expect(findContract('-- c\nSELECT 1;\n  DROP TABLE A;\n\nTRUNCATE TABLE B;')).toEqual([
      { line: 3, text: 'DROP TABLE A;' },
      { line: 5, text: 'TRUNCATE TABLE B;' },
    ]);
  });

  describe('CLI in a temp repo', () => {
    const setup = (sql: string, file = 'backend/Migrations/001.sql') => {
      const dir = tempRepo('mig-');
      commit(dir, 'chore(repo): init');
      const base = sha(dir);
      git(dir, 'checkout', '-q', '-b', 'feat/mig-x');
      write(dir, file, sql);
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'feat(db): migration');
      return { dir, base, head: sha(dir) };
    };
    type Repo = { dir: string; base: string; head: string };
    const run = ({ dir, base, head }: Repo, labels = '[]') =>
      spawnSync('node', [script('migrations.mjs')], { cwd: dir, encoding: 'utf8', env: { ...gitEnv, BASE: base, HEAD: head, LABELS: labels } });

    it('fails without the label and names file:line', () => {
      const r = run(setup('SELECT 1;\nDROP TABLE Guests;\n'));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('backend/Migrations/001.sql:2');
      expect(r.stderr).toContain('migration:contract');
    });

    it('passes with the label', () => {
      expect(run(setup('DROP TABLE Guests;\n'), '["bug","migration:contract"]').status).toBe(0);
    });

    it('fails when only other labels are present', () => {
      expect(run(setup('DROP TABLE Guests;\n'), '["bug"]').status).toBe(1);
    });

    it('passes for a safe migration and for a non-.sql file', () => {
      expect(run(setup('CREATE TABLE T (A int);\n')).status).toBe(0);
      expect(run(setup('DROP TABLE Guests;\n', 'notes.md')).status).toBe(0);
    });

    it('reads a renamed migration too', () => {
      const repo = setup('CREATE TABLE T (A int);\nCREATE TABLE U (A int);\n');
      git(repo.dir, 'mv', 'backend/Migrations/001.sql', 'backend/Migrations/002.sql');
      write(repo.dir, 'backend/Migrations/002.sql', 'CREATE TABLE T (A int);\nCREATE TABLE U (A int);\nDROP TABLE V;\n');
      git(repo.dir, 'add', '-A');
      git(repo.dir, 'commit', '-q', '-m', 'feat(db): rename');
      expect(run({ ...repo, base: repo.head, head: sha(repo.dir) }).status).toBe(1);
    });

    it('treats an empty LABELS as no labels', () => {
      expect(run(setup('DROP TABLE Guests;\n'), '').status).toBe(1);
    });

    it('takes the label from the config', () => {
      const repo = setup('DROP TABLE Guests;\n');
      write(repo.dir, '.claude/devloop.json', JSON.stringify({ migrations: { label: 'db:breaking' } }));
      expect(run(repo, '["migration:contract"]').status).toBe(1);
      const r = run(repo, '["db:breaking"]');
      expect(r.status, r.stderr).toBe(0);
    });
  });
});

describe('actions-pinned.mjs checkWorkflow', () => {
  const sha40 = 'a'.repeat(40);
  const digest = 'b'.repeat(64);

  it.each([
    `- uses: actions/checkout@${sha40} # v7.0.1`,
    `      - uses: actions/setup-node@${sha40}  # v7.1.0`,
    `    uses: owner/repo/sub/path@${sha40} # v1`,
    '      - uses: ./.github/actions/local',
    `      - uses: docker://ghcr.io/o/i@sha256:${digest}`,
    '      - run: echo uses: actions/checkout@v4',
    '# uses: actions/checkout@v4',
  ])('accepts %s', (line) => expect(checkWorkflow(line)).toEqual([]));

  it.each([
    ['tag', '- uses: actions/checkout@v4'],
    ['branch', '- uses: actions/checkout@main'],
    ['short sha', `- uses: actions/checkout@${'a'.repeat(39)} # v1`],
    ['long sha', `- uses: actions/checkout@${'a'.repeat(41)} # v1`],
    ['uppercase sha', `- uses: actions/checkout@${'A'.repeat(40)} # v1`],
    ['no comment', `- uses: actions/checkout@${sha40}`],
    ['comment without version', `- uses: actions/checkout@${sha40} # latest`],
    ['no ref', '- uses: actions/checkout'],
    ['docker tag', '- uses: docker://alpine:3.22'],
    ['docker short digest', '- uses: docker://alpine@sha256:abc'],
  ])('rejects %s', (_n, line) => expect(checkWorkflow(line)).toHaveLength(1));

  it('returns line numbers', () => {
    expect(checkWorkflow(`a: 1\n- uses: actions/checkout@${sha40} # v1\n- uses: x/y@v1\n`)).toEqual([{ line: 3, text: '- uses: x/y@v1' }]);
  });

  it('the CLI checks the workflows of the project it runs in; none is a pass', () => {
    const dir = tempDir('actions-');
    const cli = () => spawnSync('node', [script('actions-pinned.mjs')], { cwd: dir, encoding: 'utf8', env: cleanEnv });
    expect(cli().status).toBe(0);
    write(dir, '.github/workflows/ci.yml', `steps:\n  - uses: actions/checkout@${sha40} # v7\n`);
    expect(cli().status).toBe(0);
    write(dir, '.github/workflows/bad.yaml', 'steps:\n  - uses: actions/checkout@v4\n');
    const r = cli();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('bad.yaml:2');
  });
});
