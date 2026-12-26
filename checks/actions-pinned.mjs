// Every `uses:` in .github/workflows is pinned to a full commit SHA with a `# vX` comment, or a docker image digest:
// a tag can be moved to other code, a SHA cannot. A project without workflows passes.
// CI and verify run it plainly from the project root.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectRoot } from './config.mjs';

const USES = /^\s*(?:-\s+)?uses:\s*(\S+)\s*(#.*)?$/;
const PINNED = /^[\w.-]+\/[\w.-]+(\/\S+)?@[0-9a-f]{40}$/;
const DIGEST = /^docker:\/\/\S+@sha256:[0-9a-f]{64}$/;

export function checkWorkflow(text) {
  const bad = [];
  text.split('\n').forEach((line, i) => {
    const m = line.match(USES);
    if (!m) return;
    const [, ref, comment] = m;
    const ok = ref.startsWith('./') || DIGEST.test(ref) || (PINNED.test(ref) && /^#\s*v\d/.test(comment ?? ''));
    if (!ok) bad.push({ line: i + 1, text: line.trim() });
  });
  return bad;
}

if (import.meta.main) {
  const dir = join(projectRoot(), '.github/workflows');
  const errors = (existsSync(dir) ? readdirSync(dir) : [])
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => checkWorkflow(readFileSync(join(dir, f), 'utf8')).map((b) => `${f}:${b.line} ${b.text}`));
  if (errors.length) {
    console.error(`Action not pinned to a full SHA with a # vX.Y.Z comment:\n${errors.join('\n')}`);
    process.exit(1);
  }
}
