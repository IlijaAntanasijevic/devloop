import { spawn } from 'node:child_process';
import { mkdir, open, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { VerifyResult } from './types.ts';

const TAIL_LINES = 200;
// Below the size at which Claude Code cuts a command's output and shows only its start.
const TAIL_CHARS = 20_000;

// Runs a project command. Only the exit code decides; the output is never parsed, so an error cannot be reported as a pass.
export async function runCheck(root: string, dir: string, name: 'check' | 'verify', command: string): Promise<VerifyResult> {
  const started = Date.now();
  await mkdir(join(dir, 'logs'), { recursive: true });
  const path = join(dir, 'logs', `${name}-${new Date(started).toISOString().replace(/[:.]/g, '-')}.log`);
  const file = await open(path, 'w');
  try {
    // Both streams go straight into the log, in the order they were written.
    const code = await new Promise<number | null>((resolve, reject) => {
      spawn(command, { cwd: root, shell: true, stdio: ['ignore', file.fd, file.fd] }).on('error', reject).on('close', resolve);
    });
    const ok = code === 0;
    const output = ok ? '' : (await readFile(path, 'utf8')).trimEnd().split('\n').slice(-TAIL_LINES).join('\n').slice(-TAIL_CHARS);
    return { ok, output, log: relative(root, path), ms: Date.now() - started };
  } finally {
    await file.close();
  }
}

export const checkText = (name: string, r: VerifyResult) =>
  r.ok ? `${name} passed in ${Math.round((r.ms ?? 0) / 1000)}s.` : `${name} FAILED. The end of the output:\n\n${r.output}\n\nFull log: ${r.log}`;
