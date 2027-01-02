// When a person should look at the code, and what to read first. Counted from the diff and the saved debate, so it costs no tokens and never stops the work.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findContract } from '../checks/migrations.mjs';
import { plannedReviews } from '../plan/roadmap.ts';
import { branchBase, changedCounts } from './diff.ts';
import type { Changed } from './diff.ts';
import { branchDir, readRoadmap } from './project.ts';
import type { Project } from './project.ts';
import type { State } from './types.ts';

type Settings = { lines: number; rejected: number; topics: Record<string, string> };
type Rejected = { id: string; place: string; text: string; note: string };
// `covers` are the branches whose code it is about; `reviewed` is the date of the owner's look.
export type Point = { branch: string; date: string; why: string[]; topics: string[]; covers: string[]; files: (Changed & { topic?: string })[]; more: number; minutes: number; watch: string[]; rejected: Rejected[]; reviewed?: string };
// `unseen` is the code since the last look, by branch; `looked` how many lines of a branch the owner has seen.
export type Book = { unseen: Record<string, Changed[]>; looked: Record<string, number>; points: Point[] };
export const emptyBook = (): Book => ({ unseen: {}, looked: {}, points: [] });

const WATCH: Record<string, string> = {
  'sign-in': 'Sign-in: who can do this without permission, or with the ID of somebody else? Every request needs a check on the server and a test with a stranger.',
  payments: 'Payments: amounts come from the server, the same request twice charges once, and a failed payment leaves nothing half done.',
  'the data model': "The data model: does the change work on data that already exists, what separates one owner's data from another's, and what is deleted together?",
  'the public API': 'The public API: what can a client read and send, which names will you have to keep, and does an error say too much?',
  deployment: 'Deployment: are the secrets outside the code, what is open to the internet, and how do you go back to the previous version?',
};
const WATCH_SIZE = 'The whole: do the parts still fit together, is the same thing written twice, and is there something nobody needs?';
const WATCH_REJECTED = 'The rejected findings below: is each argument right?';
const WATCH_UNDO = 'What cannot be undone: try it on a copy of the real data, and make a backup first.';

const NOT_CODE = /\.(md|txt)$|^docs\/|^\.claude\/|(^|\/)(i18n|locales?)\//i;
const TEST = /(^|\/)(tests?|__tests__|specs?)\/|[._-](test|spec)\.|Tests?\.\w+$/i;
const lines = (files: Changed[]) => files.reduce((n, f) => n + f.lines, 0);

// How many files a person reads at once, how many of them are chosen by topic, and how fast. The others are the largest ones.
const MAX_FILES = 15;
const BY_TOPIC = 10;
// shortcut: a rough speed for careful reading, change it when the real times are known.
const LINES_PER_MINUTE = 20;

// Findings the implementer rejected and nobody upheld, and the ones the owner dismissed. The last answer counts, because a rejected finding can still be fixed later.
export function rejectedOf(s: State): Rejected[] {
  const last = new Map<string, Rejected | null>();
  for (const r of s.rounds) {
    const found = [r.critic, r.security, r.arch].flatMap((x) => x?.findings ?? []);
    for (const f of found) if (s.owner.some((o) => o.phase === r.phase && o.id === f.id && o.choice === 'dismiss')) last.set(`${r.phase} ${f.id}`, { id: f.id, place: `${f.file}:${f.line}`, text: f.description, note: 'dismissed by you' });
    for (const x of r.implementer?.responses ?? []) {
      const upheld = r.judge?.decisions.some((d) => d.id === x.id && d.verdict === 'upheld');
      // The critic's findings are answered one round later.
      const f = found.find((y) => y.id === x.id) ?? s.rounds.findLast((y) => y.phase === r.phase && y.round < r.round && y.critic?.findings.some((z) => z.id === x.id))?.critic!.findings.find((z) => z.id === x.id);
      last.set(`${r.phase} ${x.id}`, x.status === 'rejected' && !upheld ? { id: x.id, place: f ? `${f.file}:${f.line}` : '', text: f?.description ?? '', note: x.note } : null);
    }
  }
  return [...last.values()].filter((x) => x !== null);
}

type Branch = { branch: string; date: string; files: Changed[]; rejected: Rejected[]; planned: string[]; destructive: string[] };

// Adds a finished debate to the book, with a point when there is a reason for one. A branch that runs again replaces its own point.
export function addBranch(book: Book, x: Branch, { lines: limit, rejected: many, topics }: Settings): { book: Book; point?: Point } {
  const code = x.files.filter((f) => !NOT_CODE.test(f.path) && !TEST.test(f.path));
  const points = book.points.filter((p) => p.branch !== x.branch || p.reviewed);
  const fresh = Math.max(0, lines(code) - (book.looked[x.branch] ?? 0));
  const unseen = { ...book.unseen, [x.branch]: fresh ? code : [] };
  const topicOf = (path: string) => Object.entries(topics).find(([, re]) => re && new RegExp(re, 'i').test(path))?.[0];
  // Every topic a path matches counts as touched, not only the first one.
  const first = Object.entries(topics).filter(([t, re]) => re && !points.some((p) => p.topics.includes(t)) && code.some((f) => new RegExp(re, 'i').test(f.path))).map(([t]) => t);
  const total = Object.entries(unseen).reduce((n, [b, files]) => n + Math.max(0, lines(files) - (book.looked[b] ?? 0)), 0);
  const big = total >= limit;
  const disputed = x.rejected.length >= many;
  const why = [
    ...x.planned.map((p) => `The roadmap plans a look here: ${p}`),
    ...(x.destructive.length ? [`The next step is hard to undo: ${x.destructive.join(', ')}`] : []),
    ...(first.length ? [`The first change of ${first.join(', ')}`] : []),
    ...(big ? [`${total} lines of code since your last look`] : []),
    ...(disputed ? [`${x.rejected.length} findings were rejected`] : []),
  ];
  const next = { ...book, unseen, points };
  if (!why.length) return { book: next };
  const covers = big ? Object.keys(unseen).filter((b) => unseen[b].length) : [x.branch];
  const sum = new Map<string, number>();
  for (const f of big ? covers.flatMap((b) => unseen[b]) : code) sum.set(f.path, (sum.get(f.path) ?? 0) + f.lines);
  const rank = (t?: string) => (t && first.includes(t) ? 0 : t ? 1 : 2);
  const all = [...sum].map(([path, n]) => ({ path, lines: n, topic: topicOf(path) })).sort((a, b) => rank(a.topic) - rank(b.topic) || b.lines - a.lines);
  const files = [...all.slice(0, BY_TOPIC), ...all.slice(BY_TOPIC).sort((a, b) => b.lines - a.lines).slice(0, MAX_FILES - BY_TOPIC)];
  const point: Point = {
    branch: x.branch, date: x.date, why, topics: first, covers, files, more: all.length - files.length,
    minutes: Math.max(5, 5 * Math.ceil(lines(files) / LINES_PER_MINUTE / 5)),
    watch: [...(x.destructive.length ? [WATCH_UNDO] : []), ...first.flatMap((t) => (WATCH[t] ? [WATCH[t]] : [])), ...(big || x.planned.length ? [WATCH_SIZE] : []), ...(disputed ? [WATCH_REJECTED] : [])],
    rejected: disputed ? x.rejected : [],
  };
  return { book: { ...next, points: [...points, point] }, point };
}

// The owner has looked: counting starts again for the code the point was about.
export function reviewed(book: Book, branch: string, date: string): Book {
  const point = book.points.find((p) => p.branch === branch && !p.reviewed);
  if (!point) return book;
  const looked = { ...book.looked };
  const unseen = { ...book.unseen };
  for (const b of point.covers) {
    looked[b] = Math.max(looked[b] ?? 0, lines(unseen[b] ?? []));
    delete unseen[b];
  }
  return { unseen, looked, points: book.points.map((p) => (p === point ? { ...p, reviewed: date } : p)) };
}

export const guideText = (p: Point) =>
  [
    `# Code to look at: ${p.branch}`,
    `Why now:\n${p.why.map((w) => `- ${w}`).join('\n')}`,
    `One person, about ${p.minutes} minutes for the files below. The work does not wait for this.`,
    `## Read in this order\n\n${p.files.map((f, i) => `${i + 1}. ${f.path} (${f.lines} lines${f.topic ? `, ${f.topic}` : ''})`).join('\n')}${p.more ? `\n\nAnd ${p.more} more files with smaller or less delicate changes.` : ''}`,
    ...(p.covers.length > 1 ? [`The code is from: ${p.covers.join(', ')}.`] : []),
    `## What to watch for\n\n${p.watch.map((w) => `- ${w}`).join('\n')}`,
    ...(p.rejected.length ? [`## Rejected findings\n\n${p.rejected.map((r) => `- ${r.id}${r.place ? ` ${r.place}` : ''}${r.text ? ` ${r.text}` : ''}\n  Rejected: ${r.note}`).join('\n')}`] : []),
  ].join('\n\n') + '\n';

// On this computer only, next to the debates.
const bookPath = ({ root, cfg }: Pick<Project, 'root' | 'cfg'>) => join(root, cfg.debate.dir, 'reviews.json');
export function readBook(p: Pick<Project, 'root' | 'cfg'>): Book {
  try {
    return { ...emptyBook(), ...JSON.parse(readFileSync(bookPath(p), 'utf8')) };
  } catch {
    // nothing finished yet, or not readable: counting starts from here
    return emptyBook();
  }
}
function writeBook(p: Pick<Project, 'root' | 'cfg'>, book: Book) {
  mkdirSync(dirname(bookPath(p)), { recursive: true });
  writeFileSync(bookPath(p), JSON.stringify(book, null, 2));
}

const today = () => new Date().toLocaleDateString('sv');
export const markReviewed = (p: Pick<Project, 'root' | 'cfg'>, branch: string) => writeBook(p, reviewed(readBook(p), branch, today()));
export const openPoints = (p: Pick<Project, 'root' | 'cfg'>) => readBook(p).points.filter((x) => !x.reviewed);

// The part of a migration that goes forward; the way back always drops what it made.
const BACK = /\b(void Down\(|def (down|downgrade)\b|(exports\.|function |async )down\b)/;
const DROPS = /\b(drop_?(table|column)|remove_?(field|column)|delete_?model)\b/i;
// Of the statements CI asks a label for, only the ones that lose data. An index or a constraint can be made again.
// shortcut: a column that gets a smaller type is not seen, because it looks like one that only becomes optional.
const LOSES = /\bdrop\s+(?!(unique\s+)?index|constraint|(materialized\s+)?view|procedure|function|type|policy|trigger|not\s+null|default|identity|expression)|\btruncate\b|\bdelete\s+from\b/i;
export const isDestructive = (path: string, text: string) =>
  path.endsWith('.sql') ? findContract(text).some((x) => LOSES.test(x.text)) : /migrations?\//i.test(path) && !TEST.test(path) && DROPS.test(text.split(BACK)[0]);

// After a done debate. Returns what the owner reads at its end, or empty.
export async function afterReview(p: Project, state: State): Promise<string> {
  const { root, cfg } = p;
  const files = await changedCounts(root, await branchBase(root, cfg.mainBranch), cfg.debate.diffExclude);
  const destructive = files.map((f) => f.path).filter((f) => existsSync(join(root, f)) && /migrations?\/|\.sql$/i.test(f) && isDestructive(f, readFileSync(join(root, f), 'utf8')));
  const planned = plannedReviews(readRoadmap(root, cfg)).filter((x) => x.branch === state.branch).map((x) => x.why);
  const { book, point } = addBranch(readBook(p), { branch: state.branch, date: today(), files, rejected: rejectedOf(state), planned, destructive }, cfg.review);
  writeBook(p, book);
  if (!point) return '';
  const path = join(branchDir(root, cfg, state.branch), 'review.md');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, guideText(point));
  // The sound of the terminal: the owner is often somewhere else by now.
  if (process.stdout.isTTY) process.stdout.write('\x07');
  return `LOOK AT THE CODE YOURSELF, before the commit if you can. About ${point.minutes} minutes:\n${point.why.map((w) => `- ${w}`).join('\n')}\nWhat to read and in which order: "Code to look at" on the first screen, or ${path}`;
}
