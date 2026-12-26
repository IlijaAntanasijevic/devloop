// Every rule ID in ids.sources exists in ids.defined; ID prefixes come from ids.prefixes (regex parts without capture groups, e.g. "BL-[A-Z]+-", "D-").
// Without ids.prefixes it checks nothing. CI and verify run it plainly; with --hook it is a PostToolUse hook after an edit of a source file.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { loadConfig, projectRoot } from './config.mjs';

function files(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => files(join(path, name)));
}

// `BL-ARCH-1..3` is a range: both ends are checked, and where IDs are defined every ID in it counts.
// Numbers compare as numbers, so a zero-padded ADR-001 is ADR-1.
const idPattern = (prefixes) => new RegExp(`\\b(${prefixes.join('|')})(\\d+)(?:\\.\\.(\\d+)\\b)?`, 'g');

function known(root, ids, re) {
  const set = new Set();
  for (const f of ids.defined.flatMap((d) => files(join(root, d))).filter((f) => f.endsWith('.md'))) {
    for (const [, prefix, from, to] of readFileSync(f, 'utf8').matchAll(re)) {
      for (let n = Number(from); n <= Number(to ?? from); n++) set.add(prefix + n);
    }
  }
  return set;
}

export function findMissing(root, ids = loadConfig(root).ids) {
  if (!ids.prefixes.length) return [];
  const re = idPattern(ids.prefixes);
  const defined = known(root, ids, re);
  const missing = [];
  for (const f of ids.sources.flatMap((s) => files(join(root, s)))) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      for (const [, prefix, from, to] of line.matchAll(re)) {
        for (const n of to ? [from, to] : [from]) {
          if (!defined.has(prefix + Number(n))) missing.push(`${relative(root, f)}:${i + 1} ${prefix}${n}`);
        }
      }
    });
  }
  return missing;
}

if (import.meta.main) {
  const root = projectRoot();
  const { ids } = loadConfig(root);
  const hook = process.argv.includes('--hook');
  if (hook) {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    const path = relative(root, resolve(root, String(JSON.parse(raw).tool_input?.file_path ?? '')));
    if (!ids.sources.some((s) => path === s || path.startsWith(s + '/'))) process.exit(0);
  }
  const missing = findMissing(root, ids);
  if (missing.length) {
    console.error(`ID-jevi kojih nema u ${ids.defined.join(', ')}:\n${missing.join('\n')}`);
    process.exit(hook ? 2 : 1);
  }
}
