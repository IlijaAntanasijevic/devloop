// A changed .sql file with a destructive statement needs the PR label from migrations.label, added by the owner:
// a contract step breaks the previous release, so a person decides when it ships.
// CI runs it with BASE, HEAD (commit SHAs) and LABELS (JSON array of label names) in the environment.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config.mjs';

// Postgres and MySQL allow `ALTER TABLE t DROP x` and `TRUNCATE t`, so the words COLUMN and TABLE are optional.
const CONTRACT = new RegExp([
  String.raw`\bDROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT|(MATERIALIZED\s+)?VIEW|PROCEDURE|FUNCTION|SCHEMA|TYPE|POLICY|TRIGGER)\b`,
  String.raw`\bALTER\s+COLUMN\b`,
  String.raw`\bALTER\s+TABLE\b[^;]*?\b(DROP\s+(?!NOT\s+NULL|DEFAULT|IDENTITY|EXPRESSION)|RENAME\b|DISABLE\s+ROW\b|ALTER\s+\S+\s+(SET\s+DATA\s+)?TYPE\b)`,
  String.raw`\bTRUNCATE\s+(?!ON\b)["\[\w${'`'}]`,
  String.raw`\bDELETE\s+FROM\b`,
  String.raw`\bsp_rename\b`,
].join('|'), 'gi');
// Comments become spaces, so the line numbers stay; `/*!` is code for MySQL.
const COMMENTS = /('(?:[^']|'')*')|--[^\n]*|\/\*(?!!)[\s\S]*?\*\//g;

export function findContract(text) {
  const code = text.replace(COMMENTS, (m, string) => string ?? m.replace(/[^\n]/g, ' '));
  const lines = [...code.matchAll(CONTRACT)].map((m) => code.slice(0, m.index + m[0].length).split('\n').length);
  return [...new Set(lines)].map((line) => ({ line, text: text.split('\n')[line - 1].trim() }));
}

if (import.meta.main) {
  const { BASE, HEAD, LABELS } = process.env;
  const { label } = loadConfig().migrations;
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const hits = git('diff', '--name-only', '--no-renames', '--diff-filter=AM', `${BASE}...${HEAD}`, '--', '*.sql')
    .split('\n').filter(Boolean)
    .flatMap((file) => findContract(readFileSync(file, 'utf8')).map((h) => `${file}:${h.line} ${h.text}`));
  if (hits.length && !JSON.parse(LABELS || '[]').includes(label)) {
    console.error(`Destructive migration without a label:\n${hits.join('\n')}\nThe owner has to add the label ${label} to the PR.`);
    process.exit(1);
  }
}
