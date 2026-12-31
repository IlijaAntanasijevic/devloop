// Writes what the owner accepted into the project's rules: one file per area with a short index, and decision records.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Rules } from './planning.ts';

const INDEX = 'docs/RULES.md';
const INDEX_HEAD = '# Rules\n\nOne file per area; read only the one you work on.\n';
const AREA = /^docs\/rules\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const RECORDS = 'docs/adr';

type Docs = { rules: string[]; adr: string };
// The new text of every file, and what the config has to name so that the agents find them.
type Result = { files: Map<string, string>; docs: Partial<Docs> };

const slug = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'decision';
const line = (text: string, add: string) => `${text.trimEnd()}\n${add}\n`;

// Throws with a message for the planner when an edit cannot be made.
export function applyRules(root: string, docs: Docs, r: Rules): Result {
  const files = new Map<string, string>();
  const read = (path: string) => files.get(path) ?? (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined);
  const out: Partial<Docs> = {};
  for (const e of r.rules) {
    const area = AREA.exec(e.file)?.[1];
    // The paths come from an agent, so only rule files can be written.
    if (!area && !docs.rules.includes(e.file)) throw new Error(`"${e.file}" is not a rules file. Use ${[...docs.rules, 'docs/rules/<area>.md'].join(', ')}, with the area in small letters and hyphens.`);
    const text = read(e.file);
    if (e.old) {
      const found = (text ?? '').split(e.old).length - 1;
      if (found !== 1) throw new Error(`\`old\` occurs ${found} times in ${e.file}; it must be an exact piece that occurs once.`);
      files.set(e.file, text!.replace(e.old, () => e.new));
      continue;
    }
    if (!e.new.trim()) throw new Error(`The change in ${e.file} is empty.`);
    files.set(e.file, line(text ?? `# ${area!.replace(/-/g, ' ')}\n`, text === undefined ? `\n${e.new.trim()}` : e.new.trim()));
    if (area && !docs.rules.includes(e.file)) {
      const index = read(INDEX);
      if (!index?.includes(`rules/${area}.md`)) files.set(INDEX, line(index ?? INDEX_HEAD, `${index === undefined ? '\n' : ''}- [${area}](rules/${area}.md)`));
      if (!docs.rules.includes(INDEX)) out.rules = [...docs.rules, INDEX];
    }
  }
  const dir = docs.adr || RECORDS;
  const names = existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : [];
  let n = Math.max(0, ...names.map((f) => Number(/^(\d+)/.exec(f)?.[1] ?? 0)));
  for (const { title, text } of r.records) {
    if (!title.trim() || !text.trim()) throw new Error('A decision record needs a title and a text.');
    const number = String(++n).padStart(3, '0');
    files.set(join(dir, `${number}-${slug(title)}.md`), `# ${number}: ${title.trim()}\n\n${text.trim()}\n`);
    if (!docs.adr) out.adr = dir;
  }
  return { files, docs: out };
}

export function writeAll(root: string, files: Map<string, string>) {
  for (const [path, text] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
