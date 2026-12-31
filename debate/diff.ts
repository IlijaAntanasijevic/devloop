// Full working diff against a base commit for the debate agents.
// The implementer never commits, so new files are untracked: a temporary index stages everything
// and the diff is taken from it. The branch and the real index are never touched.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const sh = promisify(execFile);

async function withTempIndex<T>(root: string, run: (git: (...args: string[]) => Promise<string>) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'debate-index-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') };
  const git = async (...args: string[]) => (await sh('git', args, { cwd: root, env, maxBuffer: 64 << 20 })).stdout.trim();
  try {
    await git('read-tree', 'HEAD');
    await git('add', '-A'); // respects .gitignore; writes loose objects only
    return await run(git);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Where the branch left the main one. Both copies of main count, because either can be behind:
// the local one without a pull, the one on origin without a push.
export async function branchBase(root: string, mainBranch: string): Promise<string> {
  const git = async (...args: string[]) => (await sh('git', args, { cwd: root })).stdout.trim();
  const mains = (await git('for-each-ref', '--format=%(refname)', `refs/heads/${mainBranch}`, `refs/remotes/origin/${mainBranch}`)).split('\n').filter(Boolean);
  return git('merge-base', 'HEAD', ...(mains.length ? mains : [mainBranch]));
}

// `exclude` is debate.diffExclude: generated files only fill the prompt, nobody reviews them line by line.
// The glob magic makes `**/x` match x in the root folder too.
export const workingDiff = (root: string, base: string, exclude: string[]) =>
  withTempIndex(root, (git) => git('diff', '--cached', base, '--', '.', ...exclude.map((p) => `:(exclude,glob)${p}`)));

// Every changed path, generated ones included: skills are picked by path.
export const changedPaths = (root: string, base: string) =>
  withTempIndex(root, async (git) => (await git('diff', '--cached', '--name-only', base)).split('\n').filter(Boolean));
