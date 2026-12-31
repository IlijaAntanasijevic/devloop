import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { branchBase, changedPaths, workingDiff } from '../debate/diff.ts';
import { commit, git, sha, tempRepo, write } from './gitrepo.ts';

const EXCLUDE = DEFAULTS.debate.diffExclude;

describe('branchBase', () => {
  // main: old -> pushed; the branch starts at `pushed`.
  const repo = () => {
    const dir = tempRepo('base-');
    commit(dir, 'chore(repo): old');
    const old = sha(dir);
    commit(dir, 'chore(repo): pushed');
    const pushed = sha(dir);
    git(dir, 'checkout', '-q', '-b', 'feat/x-y');
    commit(dir, 'feat(x): work');
    return { dir, old, pushed };
  };

  it('is right when the local main is behind origin, and the other way round', async () => {
    const { dir, old, pushed } = repo();
    git(dir, 'update-ref', 'refs/remotes/origin/main', pushed);
    git(dir, 'update-ref', 'refs/heads/main', old);
    expect(await branchBase(dir, 'main')).toBe(pushed);
    git(dir, 'update-ref', 'refs/remotes/origin/main', old);
    git(dir, 'update-ref', 'refs/heads/main', pushed);
    expect(await branchBase(dir, 'main')).toBe(pushed);
  });

  it('works with only one of them and names a main branch that does not exist', async () => {
    const { dir, pushed } = repo();
    expect(await branchBase(dir, 'main')).toBe(pushed);
    git(dir, 'update-ref', 'refs/remotes/origin/main', pushed);
    git(dir, 'branch', '-q', '-D', 'main');
    expect(await branchBase(dir, 'main')).toBe(pushed);
    await expect(branchBase(dir, 'trunk')).rejects.toThrow('trunk');
  });
});

describe('workingDiff and changedPaths', () => {
  const repo = () => {
    const dir = tempRepo('diff-');
    write(dir, 'tracked.txt', 'old\n');
    write(dir, '.gitignore', 'ignored/\n');
    commit(dir, 'chore(repo): base');
    const base = sha(dir);
    write(dir, 'tracked.txt', 'new\n');
    write(dir, 'src/New.cs', 'class New {}\n');
    write(dir, 'ignored/secret.txt', 'never\n');
    write(dir, 'backend/Migrations/20260101_Init.Designer.cs', 'generated designer\n');
    write(dir, 'backend/Migrations/AppDbContextModelSnapshot.cs', 'generated snapshot\n');
    write(dir, 'backend/Migrations/20260101_Init.cs', 'migration body\n');
    write(dir, 'frontend/src/routeTree.gen.ts', 'generated routes\n');
    write(dir, 'frontend/package-lock.json', '{"nested lock":1}\n');
    write(dir, 'package-lock.json', '{"root lock":1}\n');
    return { dir, base };
  };

  it('shows uncommitted edits and new files as a real diff', async () => {
    const { dir, base } = repo();
    const diff = await workingDiff(dir, base, EXCLUDE);
    expect(diff).toContain('+new');
    expect(diff).toContain('+class New {}');
    expect(diff).toContain('+migration body');
  });

  it('leaves out generated files, in the root folder too, and ignored ones', async () => {
    const { dir, base } = repo();
    const diff = await workingDiff(dir, base, EXCLUDE);
    for (const text of ['generated designer', 'generated snapshot', 'generated routes', 'nested lock', 'root lock', 'never']) {
      expect(diff, text).not.toContain(text);
    }
  });

  it('the skip list comes from the caller', async () => {
    const { dir, base } = repo();
    const diff = await workingDiff(dir, base, ['src/**']);
    expect(diff).not.toContain('class New');
    expect(diff).toContain('root lock');
    expect(await workingDiff(dir, base, [])).toContain('class New');
  });

  it('lists every changed path, generated ones too, but not ignored ones', async () => {
    const { dir, base } = repo();
    const paths = await changedPaths(dir, base);
    expect(paths).toContain('src/New.cs');
    expect(paths).toContain('backend/Migrations/20260101_Init.Designer.cs');
    expect(paths).not.toContain('ignored/secret.txt');
  });

  it('does not touch the real index or the branch', async () => {
    const { dir, base } = repo();
    const before = git(dir, 'status', '--porcelain').stdout;
    await workingDiff(dir, base, EXCLUDE);
    await changedPaths(dir, base);
    expect(git(dir, 'status', '--porcelain').stdout).toBe(before);
    expect(before).toContain('?? src/');
    expect(sha(dir)).toBe(base);
  });
});
