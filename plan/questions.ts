// docs/QUESTIONS.md: the questions the owner has not answered yet. The script writes it; the owner may fill in `Answer:`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { clean } from '../debate/events.ts';
import type { Question, Way } from '../debate/types.ts';

export const QUESTIONS_FILE = 'docs/QUESTIONS.md';
export const PLANS_DIR = 'docs/plans';
export const planPath = (branch: string) => `${PLANS_DIR}/${branch}.md`;
// In place of a branch: the question comes from the documents of the project.
export const PROJECT = 'project';

// `files` is undefined until a debate has built the branch. `now` is what holds until the answer.
export type OpenQuestion = {
  id: string;
  question: string;
  options: Question['options'];
  branch: string;
  blocks: boolean;
  why: string;
  // The sensitive area; then the answer is needed before the merge.
  sensitive: string;
  now: string;
  files?: string[];
  answer: string;
  // The branches that rest on a question of the documents, known once there is a roadmap.
  needs?: string[];
};

const HEAD = '# Open questions\n\nWritten by devloop. Answer on its first screen, or after `Answer:` here.\n';
const NOT_BUILT = 'not built yet';
const RECOMMENDED = ' (by the recommendation)';
const PLAN_WAITS = 'nothing, the plan waits';
const DEBATE_WAITS = 'nothing, the debate waits';
const PART_WAITS = 'nothing, that part of the documents waits';
export const LEFT_OUT = 'left out';

// One line of text: it comes from an agent and goes into a file that is read line by line.
export const flat = (s: string) => clean(s).replace(/\s+/g, ' ').trim();
// `: ` separates a label from its description in the file.
const labelText = (label: string) => flat(label).replace(/: /g, ' - ');
export const bare = (label: string) => labelText(label).replace(/ *\(Recommended\)$/i, '');

// A plan with such a question is unfinished; a question of a debate only holds that debate.
export const planWaits = (e: OpenQuestion) => e.blocks && e.now === PLAN_WAITS;
// The branch itself asked, or it rests on a question of the documents.
export const concerns = (e: OpenQuestion, branch: string) => e.branch === branch || !!e.needs?.includes(branch);
export const isTemporary = (e: OpenQuestion) => !e.blocks && e.now !== LEFT_OUT;

export function nowText(q: Question, way: Way | 'strictest' | 'wait', phase: string): string {
  if (way === 'wait') return phase === PROJECT ? PART_WAITS : phase === 'planning' ? PLAN_WAITS : DEBATE_WAITS;
  if (way === 'leave-out') return LEFT_OUT;
  if (way === 'strictest') return `${flat(q.strictest || 'nothing is allowed')} (the strictest variant)`;
  return `${bare(q.options[0]?.label ?? 'the recommendation')}${RECOMMENDED}`;
}

// The answer is what already holds, so nothing changes.
export const sameAsNow = (e: OpenQuestion, answer: string) => e.now === `${bare(answer.split(': ')[0])}${RECOMMENDED}`;

export function renderQuestion(e: OpenQuestion): string {
  return [
    `## ${e.id} ${flat(e.question)}`,
    '',
    `- Branch: ${e.branch}`,
    ...(e.needs ? [`- Needed by: ${e.needs.join(', ') || 'none'}`] : []),
    `- Blocks: ${e.blocks ? 'yes' : 'no'}${e.why ? `, ${flat(e.why)}` : ''}`,
    `- Before the merge: ${e.sensitive ? `yes, ${e.sensitive}` : 'no'}`,
    '- Options:',
    ...e.options.map((o) => `  - ${labelText(o.label)}: ${flat(o.description)}`),
    `- For now: ${e.now}`,
    `- Files: ${e.files ? e.files.join(', ') || 'none' : NOT_BUILT}`,
    `- Answer:${e.answer ? ` ${flat(e.answer)}` : ''}`,
    '',
  ].join('\n');
}

// The text before the first question, then one part per question; parts the script does not change stay as the owner left them.
const split = (text: string) => text.split(/^(?=## Q-\d+ )/m);

function parseOne(part: string): OpenQuestion {
  const [head, ...rest] = part.split('\n');
  const [, id, question] = /^## (Q-\d+) (.*)$/.exec(head)!;
  const fields: Record<string, string> = {};
  const options: Question['options'] = [];
  let now = '';
  for (const line of rest) {
    const field = /^- ([A-Z][a-z ]*):(.*)$/.exec(line);
    const option = now === 'Options' && /^\s+- (.*?)(?:: (.*))?$/.exec(line);
    if (field) fields[(now = field[1])] = field[2].trim();
    else if (option) options.push({ label: option[1], description: option[2] ?? '' });
    else if (now === 'Answer' && line.trim()) fields.Answer = `${fields.Answer} ${line.trim()}`.trim();
  }
  const [, yes, why = ''] = /^(yes|no)?(?:, (.*))?/.exec(fields.Blocks ?? '')!;
  const files = fields.Files ?? NOT_BUILT;
  return {
    id, question, options, why,
    branch: fields.Branch ?? '',
    // A mark that cannot be read holds the work instead of letting it go on.
    blocks: yes !== 'no',
    sensitive: /^yes(?:, )?(.*)$/.exec(fields['Before the merge'] ?? '')?.[1] ?? '',
    now: fields['For now'] ?? '',
    files: files === NOT_BUILT ? undefined : files === 'none' ? [] : files.split(', ').filter(Boolean),
    answer: fields.Answer ?? '',
    ...(fields['Needed by'] !== undefined && { needs: fields['Needed by'] === 'none' ? [] : fields['Needed by'].split(', ').filter(Boolean) }),
  };
}

export const parseQuestions = (text: string): OpenQuestion[] => split(text).filter((p) => /^## Q-\d+ /.test(p)).map(parseOne);

const read = (root: string) => {
  try {
    return readFileSync(join(root, QUESTIONS_FILE), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return HEAD;
    throw e;
  }
};
export const openQuestions = (root: string) => parseQuestions(read(root));

function write(root: string, parts: string[]) {
  const path = join(root, QUESTIONS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${parts.map((p) => p.trimEnd()).join('\n\n')}\n`);
}

// `git grep` ends with 1 when it finds nothing.
function grep(root: string, ...args: string[]): string[] {
  try {
    return execFileSync('git', ['grep', '--untracked', '-I', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter(Boolean);
  } catch (e) {
    if ((e as { status?: number }).status === 1) return [];
    throw e;
  }
}

const NOT_CODE = ['--', '.', `:!${QUESTIONS_FILE}`, `:!${PLANS_DIR}`];
const MARK = '(temporary|left out): ';

// The line in a document where a rule waits for the owner.
export const openMark = (id: string) => `Open: ${id}, see ${QUESTIONS_FILE}`;
export const isOpenIn = (text: string, id: string) => new RegExp(`Open: ${id}(?!\\d)`).test(text);

// The comment the implementer leaves where the code rests on an open question.
export const mark = (id: string, now: string) => `${now === LEFT_OUT ? 'left out' : 'temporary'}: ${id}, see ${QUESTIONS_FILE}`;
export const markedFiles = (root: string, id: string) => grep(root, '-lE', `${MARK}${id}([^0-9]|$)`, ...NOT_CODE);

// shortcut: two branches that postpone at the same time can take the same number; git then shows a conflict in the file.
function nextId(root: string): string {
  const used = [...parseQuestions(read(root)).map((e) => e.id), ...grep(root, '-hoE', `${MARK}Q-[0-9]+`, ...NOT_CODE), ...grep(root, '-hoE', '^- Q-[0-9]+ ', '--', PLANS_DIR)];
  return `Q-${Math.max(0, ...used.map((x) => Number(/Q-(\d+)/.exec(x)![1]))) + 1}`;
}

// Read and written without a pause in between, because two reviewers can postpone at once.
export function addQuestion(root: string, e: Omit<OpenQuestion, 'id' | 'answer'>): string {
  const id = nextId(root);
  write(root, [...split(read(root)), renderQuestion({ ...e, id, answer: '' })]);
  return id;
}

export function changeQuestion(root: string, id: string, change: Partial<OpenQuestion>) {
  write(root, split(read(root)).map((p) => (p.startsWith(`## ${id} `) ? renderQuestion({ ...parseOne(p), ...change }) : p)));
}

export function closeQuestion(root: string, id: string) {
  const parts = split(read(root));
  const left = parts.filter((p) => !p.startsWith(`## ${id} `));
  if (left.length < parts.length) write(root, left);
}

// After a debate: where the open questions of its branch are in the code. An answered one that left no mark is finished.
export function settleFiles(root: string, branch: string, done: boolean) {
  for (const e of openQuestions(root).filter((x) => concerns(x, branch) && !x.blocks)) {
    const files = markedFiles(root, e.id);
    if (done && e.answer && !files.length) closeQuestion(root, e.id);
    else if (files.join() !== e.files?.join()) changeQuestion(root, e.id, { files });
  }
}

// Removes the comments of a question whose answer is what the code already does. Returns the files where a comment shares its line with code.
export function removeMarks(root: string, id: string): string[] {
  const pure = /^\s*(\/\/|#|--|;|%|\*|\/\*|<!--|\{\/\*|"""|')/;
  return markedFiles(root, id).filter((file) => {
    const path = join(root, file);
    const own = new RegExp(`${MARK}${id}(?!\\d)`);
    const lines = readFileSync(path, 'utf8').split('\n');
    const left = lines.filter((l) => !(own.test(l) && pure.test(l)));
    if (left.length < lines.length) writeFileSync(path, left.join('\n'));
    return left.some((l) => own.test(l));
  });
}
