// The parts of the command around the loop: check and verify, origin/HEAD, keep-awake, the profile hint.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { awakeCommand, keepAwake } from '../debate/awake.ts';
import { originHeadProblem } from '../debate/project.ts';
import { riskyTopics } from '../debate/profile.ts';
import { projectText, verifyBlock } from '../debate/prompts.ts';
import { checkText, runCheck } from '../debate/verify.ts';
import { DEFAULTS } from '../checks/config.mjs';
import { commit, git, gitEnv, tempRepo, write } from './gitrepo.ts';

const BIN = fileURLToPath(new URL('../bin/devloop.mjs', import.meta.url));
const devloop = (cwd: string, ...args: string[]) => spawnSync('node', [BIN, ...args], { cwd, encoding: 'utf8', env: gitEnv });

function project(config: object) {
  const dir = tempRepo('run-');
  write(dir, '.claude/devloop.json', JSON.stringify(config));
  write(dir, '.gitignore', '.debate/\n');
  write(dir, 'plan.md', '## Rules\n\n- r\n\n## Acceptance criteria\n\n- a\n\n## Paths\n\n- `src/a.ts`\n');
  commit(dir, 'chore(repo): base');
  git(dir, 'checkout', '-q', '-b', 'feat/x-y');
  return dir;
}

describe('runCheck', () => {
  const run = (command: string) => {
    const dir = tempRepo('check-');
    return runCheck(dir, join(dir, '.debate/b'), 'verify', command).then((r) => ({ ...r, full: readFileSync(join(dir, r.log!), 'utf8') }));
  };

  it('a pass is one line for the agent, whatever the output says; the log has everything', async () => {
    const r = await run('echo "3 FAILED"; echo more');
    expect(r).toMatchObject({ ok: true, output: '', full: '3 FAILED\nmore\n' });
    expect(checkText('verify', r).split('\n')).toHaveLength(1);
    expect(verifyBlock(r)).toBe('## Verify: green');
  });

  it('a failure keeps the end of both streams unchanged and in order, with the path to the log', async () => {
    const r = await run('echo "all tests passed"; echo "Error: cannot load a.test.ts" >&2; echo last; exit 3');
    expect(r.ok).toBe(false);
    expect(r.output).toBe('all tests passed\nError: cannot load a.test.ts\nlast');
    expect(r.log).toMatch(/^\.debate\/b\/logs\/verify-.+\.log$/);
    expect(verifyBlock(r)).toContain(r.output);
    expect(verifyBlock(r)).toContain(r.log);
  });

  it('cuts a long failure to its end, by lines and by size; a killed command fails', async () => {
    const lines = await run('seq 1 1000; exit 1');
    expect(lines.output.split('\n')).toHaveLength(200);
    expect(lines.output.endsWith('\n1000')).toBe(true);
    expect(lines.full.split('\n')).toHaveLength(1001);
    const wide = await run(`node -e "console.log('x'.repeat(50000) + 'END'); process.exitCode = 1"`);
    expect(wide.output).toHaveLength(20_000);
    expect(wide.output.endsWith('END')).toBe(true);
    expect((await run('kill -9 $$')).ok).toBe(false);
    expect((await run('no-such-command-here')).output).toContain('not found');
  });
});

describe('devloop check and devloop verify', () => {
  it('run their own command and pass on its result', () => {
    const dir = project({ check: 'echo quick', verify: 'echo full; exit 4' });
    const quick = devloop(dir, 'check');
    expect(quick).toMatchObject({ status: 0, stdout: expect.stringMatching(/^check passed in \d+s\.\n$/) });
    const full = devloop(dir, 'verify');
    expect(full.status).toBe(1);
    expect(full.stdout).toMatch(/^verify FAILED\.[\s\S]*\nfull\n[\s\S]*\.debate\/feat\/x-y\/logs\/verify-/);
  });

  it('check falls back to verify; without either they say what to do', () => {
    expect(devloop(project({ verify: 'echo full; exit 1' }), 'check').stdout).toContain('full');
    const none = devloop(project({}), 'check');
    expect(none.status).toBe(1);
    expect(none.stderr).toContain('/devloop:init');
  });

  it('the Project block names both commands', () => {
    const text = projectText(DEFAULTS, 'node "/plug/bin/devloop.mjs"');
    expect(text).toContain('`node "/plug/bin/devloop.mjs" check`');
    expect(text).toContain('`node "/plug/bin/devloop.mjs" verify`');
  });
});

describe('before a debate starts', () => {
  it('without origin/HEAD it does not start and names the command that fixes it', async () => {
    const dir = project({ verify: 'true' });
    const r = devloop(dir, 'debate', 'plan.md');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('/security-review');
    expect(r.stderr).toContain('git symbolic-ref refs/remotes/origin/HEAD refs/heads/main');
    git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main');
    expect(await originHeadProblem(dir, 'main')).toBeNull();
    git(dir, 'diff', 'origin/HEAD...'); // the command /security-review runs
  });

  it('with a remote it names set-head, which works after a push', async () => {
    const dir = project({ verify: 'true' });
    const remote = tempRepo('remote-');
    git(remote, 'checkout', '-q', '--orphan', 'x'); // so main is not checked out and can be pushed
    git(dir, 'remote', 'add', 'origin', remote);
    git(dir, 'push', '-q', 'origin', 'main');
    git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    expect(await originHeadProblem(dir, 'main')).toContain('git remote set-head origin --auto');
    git(dir, 'remote', 'set-head', 'origin', '--auto');
    expect(await originHeadProblem(dir, 'main')).toBeNull();
  });

  it('a broken origin/HEAD counts as missing', async () => {
    const dir = project({ verify: 'true' });
    git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gone');
    expect(await originHeadProblem(dir, 'main')).not.toBeNull();
  });

  it('an unknown profile is an error with the known names', () => {
    const r = devloop(project({ verify: 'true' }), 'debate', '--profile', 'cheap', 'plan.md');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('economy, balanced, max');
  });

  it('stats without a debate says so', () => {
    const r = devloop(project({ verify: 'true' }), 'stats');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('feat/x-y');
  });
});

describe('the command without a terminal', () => {
  it('prints the usage instead of opening the screens', () => {
    const r = devloop(project({}));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Usage: devloop | devloop debate');
  });

  it('a debate asks in plain text, also without --plain', () => {
    const dir = project({ verify: 'true' });
    git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main');
    write(dir, '.debate/feat/x-y/state.json', JSON.stringify({ phase: 'review', round: 2 }));
    expect(devloop(dir, 'debate', 'plan.md').stdout).toContain('There is a started debate on branch feat/x-y (phase review, round 2).\n[r] resume, [f] start fresh: ');
  });
});

describe('profile hint', () => {
  it.each([
    ['Users sign in with a password', ['sign-in']],
    ['- `src/billing/PaymentService.ts`', ['payments']],
    ['Store the date of birth; add a migration', ['personal data', 'migrations']],
    ['The author sorts books by price', []],
  ])('%s', (plan, topics) => expect(riskyTopics(plan)).toEqual(topics));
});

describe('keep-awake', () => {
  it('waits for the debate process, so it also ends after a crash', () => {
    expect(awakeCommand('darwin', 42)).toEqual(['caffeinate', '-i', '-w', '42']);
    const win = awakeCommand('win32', 42)!;
    expect(Buffer.from(win.at(-1)!, 'base64').toString('utf16le')).toContain('Wait-Process -Id 42');
    expect(awakeCommand('linux', 42)).toBeNull();
  });

  it.runIf(process.platform === 'darwin')('ends with the debate, while devloop stays open', async () => {
    const helpers = () => spawnSync('pgrep', ['-f', `caffeinate -i -w ${process.pid}`], { encoding: 'utf8' }).stdout.trim();
    const letSleep = keepAwake(() => {});
    await vi.waitFor(() => expect(helpers()).not.toBe(''));
    letSleep();
    await vi.waitFor(() => expect(helpers()).toBe(''));
  });
});
