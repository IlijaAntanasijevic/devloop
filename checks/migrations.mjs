// A changed .sql file with a destructive statement needs the PR label from migrations.label, added by the owner:
// a contract step breaks the previous release, so a person decides when it ships.
// CI runs it with BASE, HEAD (commit SHAs) and LABELS (JSON array of label names) in the environment.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config.mjs';

const CONTRACT = /\b(DROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT|VIEW|PROCEDURE|FUNCTION|SCHEMA)|ALTER\s+COLUMN|TRUNCATE\s+TABLE)\b|\bsp_rename\b/i;

export function findContract(text) {
  return text.split('\n').flatMap((line, i) => (!line.trimStart().startsWith('--') && CONTRACT.test(line) ? [{ line: i + 1, text: line.trim() }] : []));
}

if (import.meta.main) {
  const { BASE, HEAD, LABELS } = process.env;
  const { label } = loadConfig().migrations;
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const hits = git('diff', '--name-only', '--diff-filter=AM', `${BASE}...${HEAD}`, '--', '*.sql')
    .split('\n').filter(Boolean)
    .flatMap((file) => findContract(readFileSync(file, 'utf8')).map((h) => `${file}:${h.line} ${h.text}`));
  if (hits.length && !JSON.parse(LABELS || '[]').includes(label)) {
    console.error(`Destructive migration without a label:\n${hits.join('\n')}\nThe owner has to add the label ${label} to the PR.`);
    process.exit(1);
  }
}
