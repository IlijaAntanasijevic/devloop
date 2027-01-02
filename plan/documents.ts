// The documents of a project: which files a step may write, what the owner reads before a yes, and what goes on the disk.
import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { diff } from 'node:util';
import { parsePlan } from '../debate/plan.ts';
import type { Project } from '../debate/project.ts';
import { BUSINESS, SECURITY, START_FILES, projectSkills } from '../debate/project.ts';
import { MAY_WAIT } from '../debate/schemas.ts';
import type { DocumentsWork, Postponed, Question } from '../debate/types.ts';
import { bodyOf } from './file.ts';
import { PROJECT_NOTES } from './memory.ts';
import type { RuleEdit, Rules } from './planning.ts';
import { PLANS_DIR, PROJECT, QUESTIONS_FILE, isOpenIn, openMark, planPath } from './questions.ts';
import type { OpenQuestion } from './questions.ts';
import { NOT_NOW, addNotNow, dropNotNow, notNow, parseRoadmap, plannedReviews } from './roadmap.ts';
import { AREA, INDEX, RECORDS, addRecords, addToIndex, reader, replaceOnce } from './rules.ts';

export type Page = { lang: string; title: string; css: string; body: string; script: string };
// `changes` are exact edits of documents the owner already accepted; `needs` says which branches rest on an open question.
export type Documents = { files: { path: string; text: string }[]; changes: RuleEdit[]; records: Rules['records']; needs: { id: string; branches: string[] }[]; page?: Page; later?: Postponed[]; questions: Question[] } & Partial<Idea>;
// Only for a change of the idea: open questions it settles, and what changes in the code of a branch that is not merged.
type Idea = { closes: string[]; code: string[]; sensitive: boolean };
export type DocStep = 'business' | 'rules' | 'architecture' | 'design' | 'protections' | 'roadmap' | 'corrections' | 'change' | 'start' | 'skills' | 'idea';

const ARCHITECTURE = 'docs/ARCHITECTURE.md';
const DESIGN = 'docs/DESIGN.md';
export const DESIGN_PAGE = 'docs/design.html';

// A line that is the agent's idea and not the owner's words carries it until the owner accepts the text.
export const PROPOSAL = '[proposal]';
export const accepted = (text: string) => text.replaceAll(new RegExp(` *${PROPOSAL.replace(/[[\]]/g, '\\$&')}`, 'g'), '');

type Place = Pick<Project, 'root' | 'cfg'>;

// The files each step writes whole; the others change only what is there. A change of the idea can add an area of rules.
const AREAS = 'docs/rules/<area>.md';
const own = ({ cfg }: Place): Record<DocStep, string[]> => ({
  business: [BUSINESS],
  rules: [AREAS],
  architecture: [ARCHITECTURE],
  design: [DESIGN],
  protections: [cfg.docs.protections || SECURITY],
  roadmap: [cfg.docs.roadmap],
  corrections: [],
  change: [],
  start: START_FILES,
  skills: [],
  idea: [AREAS],
});
// It goes into every call of every agent.
const MAX_CLAUDE_LINES = 60;

const isPlanOnly = ({ root, cfg }: Place, branch: string) => !existsSync(join(root, cfg.debate.dir, branch, 'state.json'));

export const skillPath = (name: string) => `.claude/skills/${name}/SKILL.md`;

const MAX_SKILL_LINES = 500;
const MAX_DESCRIPTION = 1024;

// The same conditions as in the format of skills: a broken head means that the skill never loads.
export function skillProblem({ name, text }: { name: string; text: string }): string | null {
  const head = /^---\nname: (.*)\ndescription: "(.*)"\n---\n/.exec(text);
  if (!head) return `${name}: the text starts with \`---\`, \`name:\`, \`description:\` in double quotes on one line, and \`---\`.`;
  if (head[1] !== name) return `${name}: the name in the head is "${head[1]}".`;
  if (/["\\]/.test(head[2]) || head[2].length > MAX_DESCRIPTION) return `${name}: the description has at most ${MAX_DESCRIPTION} characters, without \`"\` and \`\\\` inside.`;
  return text.split('\n').length > MAX_SKILL_LINES ? `${name} has more than ${MAX_SKILL_LINES} lines.` : null;
}

// The minimum of a first version. It is here and not only in the instructions, so an agent cannot talk the owner out of it.
// shortcut: words, so it also refuses harmless things like "sign-in with Google"; the owner can still leave those out in their own words.
const MINIMUM = /\bauth(entication|orization|n|z)?\b|\b(log|sign)[- ]?(in|up|on)\b|password|permission|access control|\broles?\b|isolat|tenan|other users'? data|secret|credential|api keys?|\.env\b|\btests?\b|testing|\blint|\bbuild\b|\bci\b|code review|reviewer/i;
export const minimumProblem = (x: Pick<Postponed, 'what'> & Partial<Postponed>): string | null =>
  (x.area && x.area !== MAY_WAIT) || [x.what, x.inEnglish].some((t) => t && MINIMUM.test(t))
    ? `"${x.what}" touches the minimum of a first version (sign-in and permissions, separate data, secrets, build and tests, review), so it cannot wait. Take it out of \`later\` and keep it in the documents.`
    : null;

// Any other document of the project, by a path an agent gave: no way out of the project, and nothing only the script writes.
const isOther = ({ root }: Place, path: string) =>
  path.endsWith('.md') && normalize(path) === path && path !== QUESTIONS_FILE && !path.startsWith(`${PROJECT_NOTES}/`) && !path.startsWith(`${PLANS_DIR}/`) &&
  !/(^|\/)(node_modules|\.git)\//.test(path) && existsSync(join(root, path)) && realpathSync(join(root, path)).startsWith(realpathSync(root) + sep);

// What is there now. A plan counts until its debate starts, because after that the code follows it.
export function documentsOf(p: Place): string[] {
  const { docs } = p.cfg;
  const glob = (pattern: string) => globSync(pattern, { cwd: p.root }).map((f) => f.replaceAll('\\', '/')).sort();
  const plans = glob(`${PLANS_DIR}/**/*.md`).filter((f) => isPlanOnly(p, f.slice(PLANS_DIR.length + 1, -3)));
  const named = [BUSINESS, INDEX, ...glob('docs/rules/*.md'), ...docs.rules, ARCHITECTURE, ...glob(`${docs.adr || RECORDS}/*.md`), DESIGN, DESIGN_PAGE, docs.protections || SECURITY, docs.roadmap, ...plans, ...START_FILES, ...projectSkills(p).map(skillPath)];
  return [...new Set(named)].filter((f) => existsSync(join(p.root, f)));
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

// The policy comes first in the page, so whatever the agent wrote cannot load or send anything; a static page runs no script at all.
export const POLICY = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'';
export const pageHtml = (x: Page, clickable: boolean) =>
  `<!doctype html>\n<html lang="${escape(x.lang)}">\n<head>\n<meta charset="utf-8">\n${POLICY}${clickable ? "; script-src 'unsafe-inline'" : ''}">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escape(x.title)}</title>\n<style>\n${x.css}\n</style>\n</head>\n<body>\n${x.body}\n${clickable && x.script ? `<script>\n${x.script}\n</script>\n` : ''}</body>\n</html>\n`;

type Options = Pick<DocumentsWork, 'small' | 'design' | 'unmerged' | 'later' | 'back'>;

const readText = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

// The new text of every file the step changes. Throws with a message for the planner when something cannot be used.
export function applyDocuments(p: Place, step: DocStep, out: Documents, o: Options): Map<string, string> {
  const files = new Map<string, string>();
  const read = reader(p.root, files);
  const allowed = own(p)[step];
  const areas = allowed.includes(AREAS);
  for (const { path, text } of out.files) {
    // The paths come from an agent, so only the files of this step can be written.
    if (areas ? !AREA.test(path) : !allowed.includes(path)) throw new Error(`"${path}" cannot be written here. ${allowed.length ? `Use ${allowed.join(' and ')}${areas ? ', with the area in small letters and hyphens' : ''}; other` : 'Accepted'} documents change only through \`changes\`.`);
    if (step === 'idea' && existsSync(join(p.root, path))) throw new Error(`${path} exists, so it changes only through \`changes\`.`);
    if (!text.trim()) throw new Error(`The text of ${path} is empty.`);
    files.set(path, `${text.trimEnd()}\n`);
    if (areas) addToIndex(files, read, AREA.exec(path)![1]);
  }
  const missing = step === 'idea' ? [] : step === 'start' ? allowed.filter((f) => !files.has(f) && !existsSync(join(p.root, f))) : out.files.length ? [] : allowed;
  if (missing.length) throw new Error(`\`files\` has no ${missing.join(' and ')}; return the whole text.`);
  const claude = step === 'start' ? (files.get('CLAUDE.md') ?? '').trimEnd().split('\n').length : 0;
  if (claude > MAX_CLAUDE_LINES && !existsSync(join(p.root, 'CLAUDE.md'))) throw new Error(`CLAUDE.md has ${claude} lines and goes into every call of every agent; about 40 is enough. Name the documents instead of repeating them.`);
  if (out.records.length && !['architecture', 'corrections', 'change', 'idea'].includes(step)) throw new Error('Decision records belong to the architecture step; leave `records` empty.');
  addRecords(p.root, p.cfg.docs.adr || RECORDS, files, out.records);
  // The branch that is built but not merged follows its plan too.
  const known = step === 'skills' ? projectSkills(p).map(skillPath) : [...documentsOf(p), ...(o.unmerged && existsSync(join(p.root, planPath(o.unmerged))) ? [planPath(o.unmerged)] : [])];
  for (const e of out.changes) {
    if (!known.includes(e.file) && !files.has(e.file) && (step === 'skills' || !isOther(p, e.file))) throw new Error(`"${e.file}" is not an accepted document. These are: ${known.join(', ')}.`);
    const text = read(e.file)!;
    if (!e.old && !e.new.trim()) throw new Error(`The change in ${e.file} is empty.`);
    files.set(e.file, e.old ? replaceOnce(e.file, text, e) : `${text.trimEnd()}\n${e.new.trim()}\n`);
  }
  const { roadmap } = p.cfg.docs;
  const before = readText(join(p.root, roadmap));
  if (step === 'roadmap' && files.has(roadmap)) {
    const text = files.get(roadmap)!;
    if (text.split('\n').some((l) => l.trim() === NOT_NOW)) throw new Error(`The script writes the section "${NOT_NOW}" into ${roadmap}; leave it out.`);
    const planned = plannedReviews(text);
    const wrong = planned.find((x, i) => !branchesIn(p, files).includes(x.branch) || planned.findIndex((y) => y.phase === x.phase) !== i);
    if (wrong) throw new Error(`"Review after \`${wrong.branch}\`" in ${roadmap} needs a branch of the roadmap, and a phase has at most one such line.`);
    files.set(roadmap, addNotNow(text, [...notNow(before), ...(o.later ?? []), ...(out.later ?? [])]));
  }
  if (step === 'idea' && o.back?.length && before) files.set(roadmap, dropNotNow(read(roadmap)!, o.back));
  const waits = [...(out.later ?? []), ...(out.later ? [] : notNow(files.get(roadmap) ?? '').filter((x) => !notNow(before).some((y) => y.what === x.what)))];
  const refused = waits.map(minimumProblem).find((x) => x);
  if (refused) throw new Error(refused);
  if (step === 'design') {
    if (!out.page?.body.trim()) throw new Error('`page.body` is empty; return the whole page.');
    if (o.design !== 'clickable' && out.page.script.trim()) throw new Error('This page is static, so `page.script` must be empty.');
    files.set(DESIGN_PAGE, pageHtml(out.page, o.design === 'clickable'));
  }
  for (const [path, text] of files) {
    const skill = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1];
    const problem = skill && skillProblem({ name: skill, text });
    if (problem) throw new Error(problem);
    if (!path.startsWith(`${PLANS_DIR}/`)) continue;
    try {
      parsePlan(bodyOf(text), p.cfg.plan);
    } catch (e) {
      throw new Error(`${path}: ${(e as Error).message}`);
    }
  }
  const changedPage = files.get(DESIGN_PAGE);
  if (changedPage && !changedPage.includes(POLICY)) throw new Error(`The Content-Security-Policy line of ${DESIGN_PAGE} must stay as it is.`);
  if (o.small === 'ask' && [...files.values()].some((t) => t.includes(PROPOSAL))) throw new Error(`The owner wants every choice as a question, so a line cannot be marked ${PROPOSAL}; ask it in \`questions\`.`);
  return files;
}

// The branches of the roadmap as it is, or as it will be.
const branchesIn = (p: Place, files = new Map<string, string>()) => parseRoadmap(reader(p.root, files)(p.cfg.docs.roadmap) ?? '', (b) => new RegExp(p.cfg.git.branch).test(b)).flatMap((x) => x.branches);

// From the roadmap on: every open question has its line in a document, and the branches that rest on it are known.
export function openProblem(p: Place, step: DocStep, out: Documents, files: Map<string, string>, open: OpenQuestion[], closing: string[] = []): string | null {
  const texts = () => [...new Set([...documentsOf(p), ...files.keys()])].filter((f) => !f.startsWith(PLANS_DIR)).map((f) => [f, reader(p.root, files)(f) ?? ''] as const);
  for (const id of closing) {
    const left = texts().filter(([, text]) => isOpenIn(text, id)).map(([f]) => f);
    if (left.length) return `${id} has its answer now, but ${left.join(', ')} still says "${openMark(id)}".`;
  }
  if (!['roadmap', 'corrections', 'change', 'idea'].includes(step)) return null;
  const roadmap = branchesIn(p, files);
  if (step === 'roadmap' && !roadmap.length) return `No branch can be read from ${p.cfg.docs.roadmap}: a phase is a "## " heading, a branch is its name in backticks at the start of a table row or list item, and it matches ${p.cfg.git.branch}.`;
  for (const e of open.filter((x) => x.branch === PROJECT && !closing.includes(x.id) && !x.answer)) {
    if (!texts().some(([, text]) => isOpenIn(text, e.id))) return `${e.id} (${e.question}) is open, but no document says so. Put the line "${openMark(e.id)}" where its answer belongs.`;
    const need = out.needs.find((n) => n.id === e.id);
    if (!need && !e.needs) return `\`needs\` says nothing about ${e.id}: name the branches that rest on it.`;
    if (need && e.blocks && !need.branches.length) return `${e.id} blocks, so \`needs\` must name the branches that wait for it.`;
    const unknown = (need?.branches ?? e.needs ?? []).filter((b) => !roadmap.includes(b));
    if (unknown.length) return `${need ? `\`needs\` of ${e.id} names` : `${e.id} is needed by`} ${unknown.join(', ')}, which the roadmap does not have${need ? '' : '; name its branches in `needs`'}.`;
  }
  return null;
}

// A change of the idea leaves the finished branches in the roadmap, and gives the changed code a branch or a short debate.
export function ideaProblem(p: Place, out: Documents, files: Map<string, string>, o: Pick<DocumentsWork, 'merged' | 'unmerged'>, open: OpenQuestion[], marked: (id: string) => boolean): string | null {
  const before = branchesIn(p);
  const now = branchesIn(p, files);
  const built = [...(o.merged ?? []), ...(o.unmerged ? [o.unmerged] : [])];
  const gone = built.filter((b) => !now.includes(b));
  if (gone.length) return `${gone.join(', ')} is built, so its row stays in ${p.cfg.docs.roadmap}.`;
  if (o.merged?.length && now.every((b) => before.includes(b))) return `${o.merged.join(', ')} is merged, so ${p.cfg.docs.roadmap} needs a new branch that changes its code.`;
  if (!!o.unmerged !== !!out.code?.length) return o.unmerged ? `\`code\` must say what changes in the code of ${o.unmerged}.` : '`code` must be empty, because no branch waits for a short debate.';
  for (const id of out.closes ?? []) {
    const e = open.find((x) => x.id === id);
    if (e?.branch !== PROJECT) return `${id} is not an open question of the documents, so it cannot be in \`closes\`.`;
    if (!o.unmerged && marked(id)) return `Code rests on ${id}, so it cannot be in \`closes\`; the owner answers it on its own.`;
  }
  return null;
}

// Plans whose branch this change takes out of the roadmap. Only the owner deletes files.
export function orphans(p: Place, files: Map<string, string>): string[] {
  const now = branchesIn(p, files);
  return branchesIn(p).filter((b) => !now.includes(b)).map(planPath).filter((f) => existsSync(join(p.root, f)));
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
