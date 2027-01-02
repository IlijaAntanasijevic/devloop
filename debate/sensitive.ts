// Documents every agent works by: an agent may change one only after the owner's yes. Any other `.md` file is free, and its change is in the diff.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { changedLines } from '../plan/documents.ts';
import { PROJECT_NOTES } from '../plan/memory.ts';
import { PLANS_DIR, QUESTIONS_FILE } from '../plan/questions.ts';
import { INDEX, RECORDS } from '../plan/rules.ts';
import type { Project } from './project.ts';
import { BUSINESS, SECURITY, git } from './project.ts';
import type { State } from './types.ts';

type Place = Pick<Project, 'root' | 'cfg'>;

// As the agents read it; a name with `/` at the end is a folder.
export const sensitiveDocuments = ({ docs }: Project['cfg']): string[] =>
  [...new Set([BUSINESS, INDEX, 'docs/rules/', ...docs.rules, docs.protections || SECURITY, `${docs.adr || RECORDS}/`, `${PLANS_DIR}/`, docs.roadmap, 'CLAUDE.md', '.claude/'])];

// The notes have a guard of their own, and only the script writes the open questions.
const isSensitive = (cfg: Project['cfg'], path: string) =>
  path.endsWith('.md') && !path.startsWith(`${PROJECT_NOTES}/`) &&
  (path === QUESTIONS_FILE || path.endsWith('/CLAUDE.md') || sensitiveDocuments(cfg).some((x) => (x.endsWith('/') ? path.startsWith(x) : path === x)));

export async function readSensitive({ root, cfg }: Place): Promise<Map<string, string>> {
  const listed = (await git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md')).split('\0');
  return new Map([...new Set(listed)].filter((f) => f && isSensitive(cfg, f) && existsSync(join(root, f))).map((f) => [f, readFileSync(join(root, f), 'utf8')]));
}

// The labels the implementer uses when it asks, so that the script knows the owner's yes.
export const CHANGE = 'Change';
const allowed = (s: State, path: string) => s.answers.some((a) => a.answer.startsWith(`${CHANGE} ${path}`));

// What an agent changed without asking; the owner keeps it or gets the old text back.
export async function guardSensitive(p: Place, state: State, before: Map<string, string>, ask: (question: string, choices: Record<string, string>) => Promise<string>) {
  const now = await readSensitive(p);
  for (const path of new Set([...before.keys(), ...now.keys()])) {
    const [old, text] = [before.get(path), now.get(path)];
    if (old === text || allowed(state, path)) continue;
    const a = await ask(`An agent changed ${path} without asking. Every agent works by that document.\n\n${text === undefined ? 'The file was deleted.' : changedLines(old ?? '', text)}`, { r: 'put the old text back', k: 'keep the change' });
    if (a === 'k') continue;
    if (old === undefined) rmSync(join(p.root, path), { force: true });
    else {
      mkdirSync(dirname(join(p.root, path)), { recursive: true });
      writeFileSync(join(p.root, path), old);
    }
  }
}
