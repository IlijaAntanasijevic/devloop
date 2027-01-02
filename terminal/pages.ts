// The text screens: report, config and help. All of them are markdown shown by the same page.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE } from '../checks/config.mjs';
import { clean } from '../debate/events.ts';
import type { Project } from '../debate/project.ts';
import type { Way } from '../debate/types.ts';

export type TextLine = { text: string; bold?: boolean };

// Enough markdown for the terminal: headings and table headers bold, table rows as one line, no markers.
// shortcut: no nested lists, links or code colors, use a markdown library if the pages ever need them.
export function markdownLines(markdown: string): TextLine[] {
  const plain = (s: string) => s.replace(/\*\*|`|<\/?(details|summary)>/g, '').replace(/^_(.*)_$/, '$1');
  const source = clean(markdown).split('\n');
  const separator = (l = '') => /^\|(\s*:?-+:?\s*\|)+\s*$/.test(l);
  let code = false;
  return source.flatMap((line, i): TextLine[] => {
    if (line.startsWith('```')) {
      code = !code;
      return [];
    }
    if (code) return [{ text: `  ${line}` }];
    if (separator(line)) return [];
    if (line.startsWith('|')) {
      const cells = line.replace(/^\||\|\s*$/g, '').split(/(?<!\\)\|/).map((c) => plain(c.trim().replace(/\\\|/g, '|')));
      return [{ text: cells.filter(Boolean).join(' · '), bold: separator(source[i + 1]) }];
    }
    const heading = /^#+\s+(.*)$/.exec(line);
    return [heading ? { text: plain(heading[1]), bold: true } : { text: plain(line) }];
  });
}

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

export const reportText = (p: Project) => read(join(p.dir, 'report.md')) ?? 'No debate on this branch yet.';

// What `later` does in this project.
const WAY_TEXT: Record<Way | '', string> = { '': 'asks every time how to go on', recommendation: 'goes on by the recommendation', 'leave-out': 'leaves that part out' };

export function configText(p: Project): string {
  const flat = (v: unknown, path = ''): [string, string][] =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.entries(v).flatMap(([k, x]) => flat(x, path ? `${path}.${k}` : k))
      : [[path, typeof v === 'string' ? v : JSON.stringify(v)]];
  const own = new Map(flat(JSON.parse(read(join(p.root, CONFIG_FILE)) ?? '{}')));
  const rows = flat(p.cfg);
  const list = (of: [string, string][]) => (of.length ? of.map(([k, v]) => `${k}: ${v || 'none'}`).join('\n') : 'Nothing.');
  return [
    `A question you answer later: ${WAY_TEXT[p.cfg.questions.later as keyof typeof WAY_TEXT] ?? WAY_TEXT['']}. l changes it.`,
    `"Setup" on the first screen changes the commands, the main branch and the forms of names; for any other value run /devloop:init in a Claude session of this project, or edit ${CONFIG_FILE}.`,
    `\n## Set by this project\n\n${list(rows.filter(([k]) => own.has(k)))}`,
    `\n## Defaults\n\n${list(rows.filter(([k]) => !own.has(k)))}`,
  ].join('\n');
}

export const HELP = `## Keys

Everywhere: arrows move, enter confirms, esc goes back, ? opens this help, ctrl+c quits.
Long text: arrows, page up, page down, home and end scroll.
Before a run: left and right change a value, tab moves between model and effort.
During a run: p pauses after the current step, v shows everything the agent does.
w tells devloop that you go away: questions that can wait go on the list instead of stopping the work.
m remembers a rule, while the agents go on.
A question: arrows, or its number or letter, pick an answer; enter sends it; page up and page down scroll it.
a asks the agent back when a question is not clear; it answers and the question stays open. l answers later.
On the config screen l changes what "answer later" does in this project.
Long text: enter makes a new line, ctrl+d sends. A list: space turns a line on or off, a all of them, enter goes on.

## A project from zero

New project takes what you know, in any order: your own text, files, or the folder of an old project, of which you choose what is read. devloop says what it understood, and then writes the logic of the product, the rules by area, the architecture, the design, the protections and the roadmap. You accept each document or write what to change, also in an earlier one. Lines that end with [proposal] are the agent's idea; the mark goes away when you accept. At the end docs-critic reads everything and asks about contradictions and gaps.
Then come the setup (config, checks, git hooks, CI), the project's skills, CLAUDE.md and README.md, one commit, and the plan of the first branch. Each asks before it starts, and what you skip stays on the first screen.
The agent that knows your idea has no internet. Another one looks up only the words you confirm.
Everything is saved after each answer. Continue the project goes on from there.

## Changing the idea

Change the idea takes your words about what should be different. You first read what the change touches, then the exact edits of every document, plan, skill and start file, and docs-critic reads everything once more. For a merged branch the change becomes a new branch in the roadmap; in the branch you are on, if it is not merged, a short debate changes the code.

## A first version (MVP)

A new project asks whether it is an MVP. Then each step first shows what can wait, one line each with the reason and what should bring it back. What stays on is not built and goes into the section "Not now" of the roadmap; what you turn off stays in the product. Sign-in and permissions, separate data, secrets, the build and tests, and a review by another agent can never wait.
Its debates are shorter: the implementer, verify, the critic and the security reviewer, at most 2 rounds. "MVP" in the settings before a debate changes it for that one.
Finish the review, on a branch that is not merged, runs the steps the short debate left out. Go on from the MVP brings back what waited, puts a branch into the roadmap that goes over merged code, and makes the next debates full. Both work on another computer too, because the plan of a branch says that its debate was short.

## Code to look at

After a debate devloop says when you should read the code yourself: the first change of sign-in, payments, the data model, the public API or deployment, a lot of code since your last look, many rejected findings, a migration that is hard to undo, or a place the roadmap planned. Nothing waits for it. The guide says what to read first and what to watch for. r on that page means that you have looked, and the counting starts again.

## Documents an agent asks about

An agent may change any .md file when the work needs it. For the logic of the product, the rules, the decisions, the protections, plans, the roadmap and CLAUDE.md it asks first. The skills in .claude/ are changed by devloop itself, after you have read the edits. If one changes without a question, devloop shows you the difference and you keep it or put the old text back.

## Skills of the project

They are written before the code. After each debate in the first phase of the roadmap devloop offers to compare them with it, and then to test them, with the number of runs. Nothing of that happens without your yes.

## Planning a branch

New plan takes the next branch of the roadmap that has no plan, or a task you describe. The planner writes a draft, the implementer and the critic go through it and ask everything that would stop them, and you accept the plan or write what to change. Your answers are in its section Decisions.
A plan written earlier is compared with the code before its debate, if something changed.

## Questions you answer later

They are in docs/QUESTIONS.md. For now the recommendation holds, or that part is left out. For access, personal data, payments and deleting data the strictest variant holds, and they need an answer before the merge.
A question that blocks needs a final answer: without it a plan stays unfinished and a debate pauses.
A question of the project's documents holds only the branches that rest on it. In the documents a line "Open: Q-3" stands where its answer belongs.
Answer under Open questions on the first screen, or in the file. If the answer changes what was built, devloop shows what changes and runs a short debate.

## Memory

A note is one short rule that every agent follows from its next call on: your habits in ~/.devloop/memory hold in every project, the rules in .claude/devloop/memory in this one. What you decide for a branch wins over a note, and a rule of the project over a habit. An agent asks you when a note contradicts the project's rule files.
m during a run saves what you write. After a debate devloop proposes up to 3 notes from your answers, and saves only what you confirm. In a Claude session: /devloop:remember.
Memory on the first screen adds, changes, moves and removes notes. Each of the two places has room for 4000 characters; over that everything is still saved and sent, and devloop offers to remove some.
Agents cannot change the notes. If the files change during a run, devloop shows you what changed and asks.

## How a debate runs

1. Implement and Critique: the implementer writes, verify runs, the critic looks for problems. It repeats until nothing blocking is left.
2. Review: the security and the architecture reviewer, side by side. The implementer answers and the judge decides.
3. Checks: /code-review and /security-review, one round of fixes and the last verify.

After the last allowed round you decide about every finding that is still open. Agents never commit; at the end you get a suggested commit message.

## Pause and quit

p lets the current step finish, saves and stops. Resume is on the first screen.
ctrl+c during a run stops at once. The step that was running is repeated after a resume, the earlier ones are saved.

## Usage limits

From 90% of the 5-hour limit no new call starts. The debate waits for the reset and continues alone. When the weekly limit is reached it saves and stops.

## Commands

devloop: this terminal
devloop debate <plan.md>: straight to the settings for that plan; --help lists the options
devloop debate --plain <plan.md>: text output, also used in scripts and pipes
devloop stats [branch]: cost, tokens and time per agent; devloop stats project for the documents
devloop memory: the notes; add, edit and remove change them
devloop check, devloop verify: the project's quick and full check
devloop pentest: the pentest agent
`;
