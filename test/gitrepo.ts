import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// A Claude session sets CLAUDE_PROJECT_DIR, which would point the scripts at another project's config.
const { CLAUDE_PROJECT_DIR: _, ...env } = process.env;
export const cleanEnv = env;
// Ignore the developer's global git config (hooksPath, signing) so tests behave the same everywhere.
export const gitEnv = { ...cleanEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

export function git(dir: string, ...args: string[]) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnv });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r;
}

export function tempRepo(prefix = 'repo-') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
}

export function write(dir: string, path: string, text: string) {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

export const sha = (dir: string, ref = 'HEAD') => git(dir, 'rev-parse', ref).stdout.trim();

export function commit(dir: string, message: string, file = 'f.txt') {
  write(dir, file, `${Math.random()}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
}
