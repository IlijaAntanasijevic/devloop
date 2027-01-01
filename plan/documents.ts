// The documents of a project: which files a step may write, what the owner reads before a yes, and what goes on the disk.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { diff } from 'node:util';
import type { Project } from '../debate/project.ts';
import { BUSINESS } from '../debate/project.ts';
import type { DocumentsWork, Question } from '../debate/types.ts';
import type { RuleEdit, Rules } from './planning.ts';
import { PLANS_DIR, PROJECT, isOpenIn, openMark } from './questions.ts';
import type { OpenQuestion } from './questions.ts';
import { parseRoadmap } from './roadmap.ts';
import { AREA, INDEX, RECORDS, addRecords, addToIndex, reader, replaceOnce } from './rules.ts';

export type Page = { lang: string; title: string; css: string; body: string; script: string };
// `changes` are exact edits of documents the owner already accepted; `needs` says which branches rest on an open question.
export type Documents = { files: { path: string; text: string }[]; changes: RuleEdit[]; records: Rules['records']; needs: { id: string; branches: string[] }[]; page?: Page; questions: Question[] };
export type DocStep = 'business' | 'rules' | 'architecture' | 'design' | 'protections' | 'roadmap' | 'corrections' | 'change';

const ARCHITECTURE = 'docs/ARCHITECTURE.md';
const DESIGN = 'docs/DESIGN.md';
export const DESIGN_PAGE = 'docs/design.html';
const SECURITY = 'docs/SECURITY.md';

// A line that is the agent's idea and not the owner's words carries it until the owner accepts the text.
export const PROPOSAL = '[proposal]';
const accepted = (text: string) => text.replaceAll(new RegExp(` *${PROPOSAL.replace(/[[\]]/g, '\\$&')}`, 'g'), '');

type Place = Pick<Project, 'root' | 'cfg'>;

// The files each step writes whole; the corrections change only what is there.
const own = ({ cfg }: Place): Record<DocStep, string> => ({
  business: BUSINESS,
  rules: 'docs/rules/<area>.md',
  architecture: ARCHITECTURE,
  design: DESIGN,
  protections: cfg.docs.protections || SECURITY,
  roadmap: cfg.docs.roadmap,
  corrections: '',
  change: '',
});

const isPlanOnly = ({ root, cfg }: Place, branch: string) => !existsSync(join(root, cfg.debate.dir, branch, 'state.json'));

// What is there now. A plan counts until its debate starts, because after that the code follows it.
export function documentsOf(p: Place): string[] {
  const { docs } = p.cfg;
  const glob = (pattern: string) => globSync(pattern, { cwd: p.root }).map((f) => f.replaceAll('\\', '/')).sort();
  const plans = glob(`${PLANS_DIR}/**/*.md`).filter((f) => isPlanOnly(p, f.slice(PLANS_DIR.length + 1, -3)));
  const named = [BUSINESS, INDEX, ...glob('docs/rules/*.md'), ...docs.rules, ARCHITECTURE, ...glob(`${docs.adr || RECORDS}/*.md`), DESIGN, DESIGN_PAGE, docs.protections || SECURITY, docs.roadmap, ...plans];
  return [...new Set(named)].filter((f) => existsSync(join(p.root, f)));
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

// The policy comes first in the page, so whatever the agent wrote cannot load or send anything; a static page runs no script at all.
export const POLICY = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'';
export const pageHtml = (x: Page, clickable: boolean) =>
  `<!doctype html>\n<html lang="${escape(x.lang)}">\n<head>\n<meta charset="utf-8">\n${POLICY}${clickable ? "; script-src 'unsafe-inline'" : ''}">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escape(x.title)}</title>\n<style>\n${x.css}\n</style>\n</head>\n<body>\n${x.body}\n${clickable && x.script ? `<script>\n${x.script}\n</script>\n` : ''}</body>\n</html>\n`;

type Options = Pick<DocumentsWork, 'small' | 'design'>;

// The new text of every file the step changes. Throws with a message for the planner when something cannot be used.
export function applyDocuments(p: Place, step: DocStep, out: Documents, o: Options): Map<string, string> {
  const files = new Map<string, string>();
  const read = reader(p.root, files);
  const allowed = own(p)[step];
  for (const { path, text } of out.files) {
    // The paths come from an agent, so only the files of this step can be written.
    if (step === 'rules' ? !AREA.test(path) : path !== allowed) throw new Error(`"${path}" cannot be written here. ${allowed ? `Use ${allowed}${step === 'rules' ? ', with the area in small letters and hyphens' : ''}; other` : 'Accepted'} documents change only through \`changes\`.`);
    if (!text.trim()) throw new Error(`The text of ${path} is empty.`);
    files.set(path, `${text.trimEnd()}\n`);
    if (step === 'rules') addToIndex(files, read, AREA.exec(path)![1]);
  }
  if (allowed && !out.files.length) throw new Error(`\`files\` is empty; return the whole text of ${allowed}.`);
  if (out.records.length && !['architecture', 'corrections', 'change'].includes(step)) throw new Error('Decision records belong to the architecture step; leave `records` empty.');
  addRecords(p.root, p.cfg.docs.adr || RECORDS, files, out.records);
  const known = documentsOf(p);
  for (const e of out.changes) {
    if (!known.includes(e.file) && !files.has(e.file)) throw new Error(`"${e.file}" is not an accepted document. These are: ${known.join(', ')}.`);
    const text = read(e.file)!;
    if (!e.old && !e.new.trim()) throw new Error(`The change in ${e.file} is empty.`);
    files.set(e.file, e.old ? replaceOnce(e.file, text, e) : `${text.trimEnd()}\n${e.new.trim()}\n`);
  }
  if (step === 'design') {
    if (!out.page?.body.trim()) throw new Error('`page.body` is empty; return the whole page.');
    if (o.design !== 'clickable' && out.page.script.trim()) throw new Error('This page is static, so `page.script` must be empty.');
    files.set(DESIGN_PAGE, pageHtml(out.page, o.design === 'clickable'));
  }
  const changedPage = files.get(DESIGN_PAGE);
  if (changedPage && !changedPage.includes(POLICY)) throw new Error(`The Content-Security-Policy line of ${DESIGN_PAGE} must stay as it is.`);
  if (o.small === 'ask' && [...files.values()].some((t) => t.includes(PROPOSAL))) throw new Error(`The owner wants every choice as a question, so a line cannot be marked ${PROPOSAL}; ask it in \`questions\`.`);
  return files;
}

// From the roadmap on: every open question has its line in a document, and the branches that rest on it are known.
export function openProblem(p: Place, step: DocStep, out: Documents, files: Map<string, string>, open: OpenQuestion[], closing?: string): string | null {
  const texts = () => [...new Set([...documentsOf(p), ...files.keys()])].filter((f) => !f.startsWith(PLANS_DIR)).map((f) => [f, reader(p.root, files)(f) ?? ''] as const);
  const left = closing && texts().filter(([, text]) => isOpenIn(text, closing)).map(([f]) => f);
  if (left && left.length) return `${closing} has its answer now, but ${left.join(', ')} still says "${openMark(closing!)}".`;
  if (!['roadmap', 'corrections', 'change'].includes(step)) return null;
  const roadmap = parseRoadmap(reader(p.root, files)(p.cfg.docs.roadmap) ?? '', (b) => new RegExp(p.cfg.git.branch).test(b)).flatMap((x) => x.branches);
  if (step === 'roadmap' && !roadmap.length) return `No branch can be read from ${p.cfg.docs.roadmap}: a phase is a "## " heading, a branch is its name in backticks at the start of a table row or list item, and it matches ${p.cfg.git.branch}.`;
  for (const e of open.filter((x) => x.branch === PROJECT && x.id !== closing && !x.answer)) {
    if (!texts().some(([, text]) => isOpenIn(text, e.id))) return `${e.id} (${e.question}) is open, but no document says so. Put the line "${openMark(e.id)}" where its answer belongs.`;
    const need = out.needs.find((n) => n.id === e.id);
    if (!need && !e.needs) return `\`needs\` says nothing about ${e.id}: name the branches that rest on it.`;
    if (need && e.blocks && !need.branches.length) return `${e.id} blocks, so \`needs\` must name the branches that wait for it.`;
    const unknown = need?.branches.filter((b) => !roadmap.includes(b)) ?? [];
    if (unknown.length) return `\`needs\` of ${e.id} names ${unknown.join(', ')}, which the roadmap does not have.`;
  }
  return null;
}

// Changed lines with one line around them, like a short diff.
export function changedLines(before: string, now: string): string {
  // `diff` marks a line only the first text has with 1, and one only the second has with -1.
  const all = diff(before.split('\n'), now.split('\n'));
  return all.flatMap(([op, l], i) => (op ? [`${op > 0 ? '-' : '+'} ${l}`] : all[i - 1]?.[0] || all[i + 1]?.[0] ? [`  ${l}`] : [])).join('\n');
}

// What the owner reads: a new document whole, an existing one as its differences.
export function documentsText(root: string, files: Map<string, string>): string {
  const parts = [...files].flatMap(([path, text]) => {
    const before = existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;
    if (path === DESIGN_PAGE && before === undefined) return [`# ${path}\n\nThe page you can open in the browser.`];
    if (before === undefined) return [`# ${path}\n\n${text.trimEnd()}`];
    return accepted(text) === before ? [] : [`# ${path}: what changes\n\n\`\`\`\n${changedLines(before, text)}\n\`\`\``];
  });
  return parts.join('\n\n') || 'Nothing changes.';
}

export const finalTexts = (files: Map<string, string>) => new Map([...files].map(([path, text]) => [path, accepted(text)] as const));

// What the config has to name, so that the agents of planning and of the debate find the new documents.
export function docsPatch({ cfg }: Place, files: Map<string, string>): Partial<{ rules: string[]; adr: string; protections: string }> {
  const { docs } = cfg;
  const rules = [BUSINESS, INDEX, ARCHITECTURE, DESIGN].filter((f) => files.has(f) && !docs.rules.includes(f));
  return {
    ...(rules.length && { rules: [...docs.rules, ...rules] }),
    ...(!docs.adr && [...files.keys()].some((f) => f.startsWith(`${RECORDS}/`)) && { adr: RECORDS }),
    ...(!docs.protections && files.has(SECURITY) && { protections: SECURITY }),
  };
}
