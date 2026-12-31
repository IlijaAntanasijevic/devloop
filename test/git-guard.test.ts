import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { check, IMPLEMENTER_GIT_DENY } from '../hooks/git-guard.mjs';
import { cleanEnv, git, write } from './gitrepo.ts';

const script = fileURLToPath(new URL('../hooks/git-guard.mjs', import.meta.url));

// A fake `git branch --show-current`: the guard asks for the branch of the directory a command runs in.
const on = (branch: string) => () => branch;
const run = (command: unknown, branch = 'feat/x-y', extra: object = {}, cfg = DEFAULTS) =>
  check({ tool_name: 'Bash', tool_input: { command }, cwd: '/repo', ...extra }, on(branch), cfg);
const blocked = expect.any(String);

describe('git-guard: commit on main', () => {
  it('blocks a commit on main and allows it on a feature branch', () => {
    expect(run('git commit -m x', 'main')).toEqual(blocked);
    expect(run('git commit -m x', 'feat/x-y')).toBeNull();
  });

  it.each([
    ['git -C . commit -m x'],
    ['/usr/bin/git commit -m x'],
    ['git -c user.name=a commit -m x'],
    ['git status && git commit -m x'],
    ['git add -A; git commit -m x'],
    ['git add -A | git commit -m x'],
    ['echo a || git commit -m x'],
    ['git add -A\ngit commit -m x'],
  ])('blocks on main: %s', (cmd) => {
    expect(run(cmd, 'main')).toEqual(blocked);
  });

  it('uses the branch of the directory given by -C', () => {
    const branchOf = (dir: string) => (dir === '/wt/main' ? 'main' : 'feat/x-y');
    const ev = (command: string) => check({ tool_name: 'Bash', tool_input: { command }, cwd: '/repo' }, branchOf, DEFAULTS);
    expect(ev('git -C /wt/main commit -m x')).toEqual(blocked);
    expect(ev('git -C /wt/other commit -m x')).toBeNull();
    expect(ev('git commit -m x')).toBeNull();
  });

  it('does not mistake other text for a commit', () => {
    expect(run('git log --grep "git commit"', 'main')).toBeNull();
    expect(run('echo "git commit"', 'main')).toBeNull();
    expect(run('git status', 'main')).toBeNull();
  });
});

describe('git-guard: push to main', () => {
  it.each([
    'git push origin main', 'git push origin feat:main', 'git push origin +main', 'git push origin refs/heads/main', 'git push origin HEAD:main',
    'git push origin HEAD:refs/heads/main', 'git push origin feat/x:refs/heads/main', 'git push origin :main', 'git push --force-with-lease origin main',
    "git push origin 'main'", 'git push origin feat/x main', 'git push --all', 'git push origin --all', 'git push --mirror', 'git push origin --mirror',
  ])('blocks %s even from a feature branch', (cmd) => {
    expect(run(cmd, 'feat/x-y')).toEqual(blocked);
  });

  it.each(['git push', 'git push origin HEAD', 'git push -u origin HEAD', 'git push origin @', 'git push origin'])('blocks %s while on main', (cmd) => {
    expect(run(cmd, 'main')).toEqual(blocked);
  });

  it.each(['git push', 'git push origin HEAD', 'git push -u origin feat/x-y', 'git push --set-upstream origin HEAD', 'git push origin feat/x-y:feat/x-y', 'git push --force-with-lease origin feat/x-y'])(
    'allows %s on a feature branch',
    (cmd) => {
      expect(run(cmd, 'feat/x-y')).toBeNull();
    },
  );

  it('allows pushing a tag while on main', () => {
    expect(run('git push origin v1.0.0', 'main')).toBeNull();
    expect(run('git push origin refs/tags/v1.0.0', 'main')).toBeNull();
    expect(run('git push origin tag v1.0.0', 'main')).toBeNull();
  });

  it('allows --tags while on main (it pushes tags only; pre-push lets tags pass too)', () => {
    expect(run('git push --tags', 'main')).toBeNull();
    expect(run('git push --tags origin', 'main')).toBeNull();
  });
});

describe('git-guard: skipping hooks', () => {
  it.each([
    'git commit --no-verify -m x', 'git commit -m x --no-verify', 'git push --no-verify', 'git push origin feat/x-y --no-verify',
    'git commit -n -m x', 'git commit -nm x', 'git commit -an', 'git commit -m x -n', 'git commit -anm x',
  ])('blocks %s', (cmd) => {
    expect(run(cmd, 'feat/x-y')).toEqual(blocked);
  });

  it.each(['git commit -m "text -n"', "git commit -m 'text --no-verify'", 'git commit -am "fix"', 'git commit --amend --no-edit', 'git push -n origin feat/x-y'])('allows %s', (cmd) => {
    expect(run(cmd, 'feat/x-y')).toBeNull();
  });
});

describe('git-guard: core.hooksPath', () => {
  it.each([
    'git -c core.hooksPath=/dev/null commit -m x', 'git config --unset core.hooksPath', 'git config core.hooksPath other', 'git config --global core.hooksPath /x',
    'git config core.hookspath other', 'git -c core.hooksPath= status', 'git config core.hooksPath ./.githooks',
  ])('blocks %s', (cmd) => {
    expect(run(cmd)).toEqual(blocked);
  });

  it.each(['git config core.hooksPath .githooks', 'git config core.hooksPath ".githooks"', 'git -c core.hooksPath=.githooks status'])('allows %s', (cmd) => {
    expect(run(cmd)).toBeNull();
  });
});

describe('git-guard: merging a PR', () => {
  it.each(['gh pr merge 12', 'gh pr merge 12 --squash --auto', 'gh  pr  merge'])('blocks %s', (cmd) => {
    expect(run(cmd)).toEqual(blocked);
  });
  it.each(['gh pr view 12', 'gh pr create --draft', 'gh pr checks'])('allows %s', (cmd) => {
    expect(run(cmd)).toBeNull();
  });
});

describe('git-guard: devloop:implementer', () => {
  const implementer = { agent_type: 'devloop:implementer' };

  it.each(IMPLEMENTER_GIT_DENY)('blocks git %s', (sub) => {
    expect(run(`git ${sub} x`, 'feat/x-y', implementer)).toEqual(blocked);
  });

  it('blocks the denied commands in forms prefix rules miss', () => {
    expect(run('git -C . commit -m x', 'feat/x-y', implementer)).toEqual(blocked);
    expect(run('/usr/bin/git push', 'feat/x-y', implementer)).toEqual(blocked);
    expect(run('git status && git reset --hard', 'feat/x-y', implementer)).toEqual(blocked);
  });

  it.each(['git diff', 'git log --oneline', 'git status', 'git diff HEAD~1 -- backend', 'git show HEAD'])('allows %s', (cmd) => {
    expect(run(cmd, 'feat/x-y', implementer)).toBeNull();
  });

  it('only restricts the implementer', () => {
    expect(run('git checkout x', 'feat/x-y')).toBeNull();
    expect(run('git checkout x', 'feat/x-y', { agent_type: 'devloop:critic' })).toBeNull();
    expect(run('git checkout x', 'feat/x-y', { agent_type: 'implementer' })).toBeNull();
  });

  it('lists the denied subcommands (claude.ts builds its --disallowedTools from it)', () => {
    expect(IMPLEMENTER_GIT_DENY).toEqual(expect.arrayContaining(['commit', 'push', 'checkout', 'reset']));
    expect(IMPLEMENTER_GIT_DENY).not.toContain('diff');
  });
});

describe('git-guard: other tools and input', () => {
  it.each(['Write', 'Edit', 'Read', 'WebFetch', 'Grep'])('returns null for %s', (tool) => {
    expect(check({ tool_name: tool, tool_input: { command: 'git commit --no-verify', file_path: 'core.hooksPath' } }, on('main'), DEFAULTS)).toBeNull();
  });

  it('copes with a missing command', () => {
    expect(check({ tool_name: 'Bash', tool_input: {} }, on('main'), DEFAULTS)).toBeNull();
    expect(check({ tool_name: 'Bash' }, on('main'), DEFAULTS)).toBeNull();
  });
});

describe('git-guard: values from the config', () => {
  const cfg = { ...DEFAULTS, mainBranch: 'develop', git: { ...DEFAULTS.git, hooksPath: '.husky' } };

  it('guards the configured main branch, not main', () => {
    expect(run('git commit -m x', 'develop', {}, cfg)).toContain('develop');
    expect(run('git commit -m x', 'main', {}, cfg)).toBeNull();
    expect(run('git push origin develop', 'feat/x-y', {}, cfg)).toEqual(blocked);
    expect(run('git push origin HEAD:refs/heads/develop', 'feat/x-y', {}, cfg)).toEqual(blocked);
    expect(run('git push origin main', 'feat/x-y', {}, cfg)).toBeNull();
    expect(run('git push', 'develop', {}, cfg)).toEqual(blocked);
  });

  it('a branch name with regex characters is matched literally', () => {
    const odd = { ...DEFAULTS, mainBranch: 'release.1' };
    expect(run('git push origin release.1', 'feat/x-y', {}, odd)).toEqual(blocked);
    expect(run('git push origin releasex1', 'feat/x-y', {}, odd)).toBeNull();
  });

  it('allows only the configured hooksPath', () => {
    expect(run('git config core.hooksPath .husky', 'feat/x-y', {}, cfg)).toBeNull();
    expect(run('git config core.hooksPath .githooks', 'feat/x-y', {}, cfg)).toEqual(blocked);
  });
});

describe('git-guard.mjs as a hook process', () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'guard-')));
  const hook = (event: object, dir = project) =>
    spawnSync('node', [script], { input: JSON.stringify(event), cwd: dir, encoding: 'utf8', env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir } });

  it('exits 2 with a reason on stderr for a blocked call', () => {
    const r = hook({ tool_name: 'Bash', tool_input: { command: 'git commit --no-verify -m x' }, cwd: project });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('git hooks');
  });

  it('exits 0 for an allowed call', () => {
    expect(hook({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: project }).status).toBe(0);
    expect(hook({ tool_name: 'Read', tool_input: {} }).status).toBe(0);
  });

  it('a session in a folder above the repo follows the rules of the repo', () => {
    const outer = realpathSync(mkdtempSync(join(tmpdir(), 'guard-outer-')));
    const inner = join(outer, 'app');
    mkdirSync(inner);
    git(inner, 'init', '-q', '-b', 'v1');
    write(inner, '.claude/devloop.json', '{ "mainBranch": "v1" }');
    const status = (command: string, cwd = outer) => hook({ tool_name: 'Bash', tool_input: { command }, cwd }, outer).status;
    for (const c of ['cd app && git push origin v1', '(cd app; git push origin v1)', 'git -C app push origin v1', `cd ${inner}\ngit push origin HEAD:v1`]) expect(status(c), c).toBe(2);
    expect(status('git push origin v1', inner)).toBe(2);
    expect(status('cd app && git push origin feat/x-y')).toBe(0);
    // Another repo or no repo: the session's own config, here the defaults.
    expect(status('git push origin main')).toBe(2);
    expect(status('git push origin v1')).toBe(0);
  });

  it('a broken config blocks instead of letting git through', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'guard-bad-')));
    write(dir, '.claude/devloop.json', '{ nope');
    const r = hook({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: dir }, dir);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('devloop.json');
  });
});

describe('git-guard: forms found in review', () => {
  it.each(['git commit --no-verif -m x', 'git push --no-veri origin feat/x-y', 'git push origin heads/main'])('blocks %s', (cmd) => {
    expect(run(cmd)).toEqual(blocked);
  });
  it.each(['git config --get core.hooksPath', 'git push --tags origin'])('allows %s on main', (cmd) => {
    expect(run(cmd, 'main')).toBeNull();
  });
});
