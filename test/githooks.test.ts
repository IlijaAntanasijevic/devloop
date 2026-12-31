import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { git, gitEnv, tempRepo, write } from './gitrepo.ts';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const hooks = join(plugin, 'githooks');
const hasSh = !spawnSync('sh', ['-c', 'true']).error;

// Git hooks are POSIX sh scripts that init copies into a project's .githooks/, next to tools/checks/.
describe.skipIf(!hasSh)('githooks', () => {
  // The hooks run tools/checks/ from the repo's own top level, so the temp repo gets the copies init would make.
  const repo = (config?: object) => {
    const dir = tempRepo('hooks-');
    mkdirSync(join(dir, 'tools/checks'), { recursive: true });
    for (const f of ['commits.mjs', 'config.mjs']) copyFileSync(join(plugin, 'checks', f), join(dir, 'tools/checks', f));
    if (config) write(dir, '.claude/devloop.json', JSON.stringify(config));
    git(dir, 'config', 'core.hooksPath', hooks);
    return dir;
  };
  const tryCommit = (dir: string, message: string, file = 'f.txt') => {
    write(dir, file, `${Math.random()}\n`);
    git(dir, 'add', '-A');
    return spawnSync('git', ['-C', dir, 'commit', '-q', '-m', message], { encoding: 'utf8', env: gitEnv });
  };

  it('pre-commit: allows the first commit on main, rejects the second', () => {
    const dir = repo();
    expect(tryCommit(dir, 'chore(repo): init').status).toBe(0);
    const second = tryCommit(dir, 'chore(repo): second', 'g.txt');
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('No commits on the main branch');
    expect(git(dir, 'rev-list', '--count', 'HEAD').stdout.trim()).toBe('1');
  });

  it('pre-commit: guards the main branch from the config', () => {
    const dir = repo({ mainBranch: 'develop' });
    expect(tryCommit(dir, 'chore(repo): init').status).toBe(0);
    expect(tryCommit(dir, 'chore(repo): on main is fine now', 'g.txt').status).toBe(0);
    git(dir, 'checkout', '-q', '-b', 'develop');
    expect(tryCommit(dir, 'chore(repo): on develop', 'h.txt').stderr).toContain('No commits on the develop branch');
  });

  it('use the config of the repo, not of the folder a Claude session is open in', () => {
    const dir = repo({ mainBranch: 'v1', git: { commitTypes: [] } });
    expect(tryCommit(dir, 'First one').status).toBe(0);
    git(dir, 'checkout', '-q', '-b', 'v1');
    write(dir, 'g.txt', 'x');
    git(dir, 'add', '-A');
    const env = { ...gitEnv, CLAUDE_PROJECT_DIR: tempRepo('session-') };
    const run = () => spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'Second one'], { encoding: 'utf8', env });
    expect(run().stderr).toContain('No commits on the v1 branch');
    git(dir, 'checkout', '-q', '-b', 'work');
    expect(run().status).toBe(0);
  });

  it('commit-msg: a feature branch takes a good message and rejects a bad one', () => {
    const dir = repo();
    expect(tryCommit(dir, 'chore(repo): init').status).toBe(0);
    git(dir, 'checkout', '-q', '-b', 'feat/x-y');
    expect(tryCommit(dir, 'feat(guests): add table', 'a.txt').status).toBe(0);
    const bad = tryCommit(dir, 'add table', 'b.txt');
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain('"add table"');
    expect(git(dir, 'rev-list', '--count', 'HEAD').stdout.trim()).toBe('2');
  });

  it('commit-msg: the first commit on main still needs a valid message', () => {
    expect(tryCommit(repo(), 'first commit').status).not.toBe(0);
  });

  it("allows a merge commit with git's default message", () => {
    const dir = repo();
    expect(tryCommit(dir, 'chore(repo): init').status).toBe(0);
    git(dir, 'checkout', '-q', '-b', 'feat/x-y');
    expect(tryCommit(dir, 'feat(guests): add table', 'a.txt').status).toBe(0);
    git(dir, 'checkout', '-q', 'main');
    const merge = spawnSync('git', ['-C', dir, 'merge', '--no-ff', '--no-edit', 'feat/x-y'], { encoding: 'utf8', env: { ...gitEnv, GIT_EDITOR: 'true' } });
    expect(merge.status, merge.stderr).toBe(0);
    expect(git(dir, 'log', '-1', '--format=%s').stdout).toMatch(/^Merge branch/);
  });

  describe('pre-push', () => {
    const zero = '0'.repeat(40);
    const sha = 'a'.repeat(40);
    const pushIn = (dir: string, input: string) =>
      spawnSync('sh', [join(hooks, 'pre-push'), 'origin', 'git@example.com:x/y.git'], { cwd: dir, input, encoding: 'utf8', env: gitEnv });
    const push = (localRef: string, remoteRef: string, remoteSha: string, dir = repo()) => pushIn(dir, `${localRef} ${sha} ${remoteRef} ${remoteSha}\n`);

    it('rejects an update of main on the remote', () => {
      const r = push('refs/heads/feat/x', 'refs/heads/main', sha);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('No push to main');
    });

    it('allows the very first push, which creates main', () => {
      expect(push('refs/heads/main', 'refs/heads/main', zero).status).toBe(0);
    });

    it('allows tags and other branches', () => {
      const dir = repo();
      expect(push('refs/tags/v1.0.0', 'refs/tags/v1.0.0', zero, dir).status).toBe(0);
      expect(push('refs/heads/feat/x', 'refs/heads/feat/x', sha, dir).status).toBe(0);
      expect(push('refs/heads/feat/x', 'refs/heads/feat/x', zero, dir).status).toBe(0);
    });

    it('rejects when main is among several refs', () => {
      expect(pushIn(repo(), `refs/heads/feat/x ${sha} refs/heads/feat/x ${zero}\nrefs/heads/a ${sha} refs/heads/main ${sha}\n`).status).toBe(1);
    });

    it('guards the main branch from the config', () => {
      const dir = repo({ mainBranch: 'develop' });
      expect(push('refs/heads/feat/x', 'refs/heads/main', sha, dir).status).toBe(0);
      expect(push('refs/heads/feat/x', 'refs/heads/develop', sha, dir).stderr).toContain('No push to develop');
    });

    it('allows an empty push', () => {
      expect(pushIn(repo(), '').status).toBe(0);
    });
  });
});
