// The plan file of a branch: the planner writes the sections, the script adds `Planned on` and the owner's own answers.
import { flat, QUESTIONS_FILE } from './questions.ts';
import type { OpenQuestion } from './questions.ts';
import type { Answer } from '../debate/types.ts';

const DECISIONS = '## Decisions';

export const plannedOn = (text: string) => /^Planned on: ([0-9a-f]{7,40})\s*$/m.exec(text)?.[1];

// Under the commit, in git: this branch had the short debate, so a later session knows what its code has not been through.
const SHORT = 'Short debate: without the architecture reviewer, the judge, /code-review and /security-review';
export const isShort = (text: string) => text.split('\n').includes(SHORT);
export function markShort(text: string, on: boolean): string {
  if (on === isShort(text)) return text;
  const lines = text.split('\n');
  // With the empty line that came in with it.
  if (!on) return lines.filter((l, i) => l !== SHORT && !(!l && lines[i - 1] === SHORT && !lines[i - 2])).join('\n');
  const commit = lines.findIndex((l) => /^Planned on: /.test(l));
  const title = lines.findIndex((l) => /^# /.test(l));
  if (commit >= 0) lines.splice(commit + 1, 0, SHORT);
  else if (title >= 0) lines.splice(title + 1, 0, '', SHORT);
  else lines.unshift(SHORT, '');
  return lines.join('\n');
}

const parts = (text: string) => text.split(/^(?=## )/m);
const isDecisions = (part: string) => /^## Decisions\s*$/m.test(part.split('\n')[0]);

// What the planner works on: the sections, without the title, the commit and the decisions.
export const bodyOf = (text: string) => parts(text).filter((p) => p.startsWith('## ') && !isDecisions(p)).join('').trim();
export const decisionsOf = (text: string) => (parts(text).find(isDecisions)?.split('\n').slice(1).join('\n').split(/^(?=- )/m) ?? []).map((l) => l.trim()).filter((l) => l.startsWith('- '));

// Who recommended it does not matter once the owner has chosen.
export const decisionLine = (question: string, answer: string) => `- ${flat(question)} ${flat(answer).replace(/ *\(Recommended\)(?=:|$)/i, '')}`;
export const openLine = (e: Pick<OpenQuestion, 'id' | 'question' | 'blocks' | 'now'>) =>
  `- ${e.id} ${flat(e.question)} Open, ${e.blocks ? 'blocks the work' : `for now: ${e.now}`} (${QUESTIONS_FILE})`;

// The answers as lines; a postponed one says what holds for now.
export const answerLines = (answers: Answer[], open: OpenQuestion[]) =>
  answers.map((a) => {
    const e = open.find((x) => x.id === a.postponed);
    return e ? openLine(e) : decisionLine(a.question, a.answer);
  });

export const planFile = (branch: string, commit: string, body: string, decisions: string[]) =>
  `${[`# ${branch}`, `Planned on: ${commit}`, body, ...(decisions.length ? [`${DECISIONS}\n${decisions.join('\n')}`] : [])].join('\n\n')}\n`;

// The final answer replaces the open line.
export const resolveDecision = (text: string, id: string, question: string, answer: string) =>
  text.split('\n').map((l) => (l.startsWith(`- ${id} `) ? decisionLine(question, answer) : l)).join('\n');
