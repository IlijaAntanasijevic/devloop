import { QUESTIONS_FILE, mark } from '../plan/questions.ts';
import type { OpenQuestion } from '../plan/questions.ts';
import { checkText } from './verify.ts';
import type { Answer, AuthorResponse, Decision, Finding, ImplementerOutput, LateAnswer, Phase, Question, VerifyResult } from './types.ts';

const json = (v: unknown) => '```json\n' + JSON.stringify(v, null, 2) + '\n```';
const code = (x: string) => `\`${x}\``;
const list = (xs: string[]) => (xs.length ? xs.map(code).join(', ') : 'none');

type ProjectConfig = { mainBranch: string; docs: { rules: string[]; protections: string; adr: string; locked: string[] }; language: { documents: string; questions: string } };

// What the agents know about the project; their own text stays generic. `devloop` is the command that runs check and verify with short output.
export const projectText = (c: ProjectConfig, devloop: string) =>
  [
    `- Main branch: ${code(c.mainBranch)}; changes are against it.`,
    `- Check (quick, for the implementer): ${code(`${devloop} check`)}. It prints one line after a pass, and the end of the output with the path to the full log after a failure.`,
    `- Verify (full build, lint and tests): ${code(`${devloop} verify`)}. The script runs it once after every implementer round.`,
    `- Project rules: ${c.docs.rules.length ? list(c.docs.rules) : 'no separate files, the rules are in CLAUDE.md'}.`,
    `- Protection table (every row has a protection: a test, lint, ADR or ops checklist): ${c.docs.protections ? code(c.docs.protections) : 'none'}.`,
    `- ADRs: ${c.docs.adr ? code(c.docs.adr) : 'none'}.`,
    `- Locked paths (the implementer does not change them): ${list(c.docs.locked)}.`,
    ...(c.language.questions ? [`- Language of everything you ask or tell the owner (questions, options, reasons): ${c.language.questions}.`] : []),
    ...(c.language.documents ? [`- Language of the plan, the rules and other documents: ${c.language.documents}. The section names of a plan stay as they are.`] : []),
  ].join('\n');

export const projectBlock = (project: string) => (project ? `## Project\n\n${project}` : '');

export const verifyBlock = (v: VerifyResult) =>
  v.ok ? '## Verify: green' : `## Verify: RED\n\n\`\`\`text\n${checkText('verify', v)}\n\`\`\``;

// What `Decisions` and an open question mean, only when the plan has them.
const decisionsNote = (plan: string) =>
  /^## Decisions\s*$/m.test(plan)
    ? `\n\n## About the decisions in the plan\n\nThe section \`Decisions\` holds the owner's own answers from before the debate. They bind every agent and are not disputed as a finding. A line that starts with an ID like \`Q-3\` is still open: what it says holds for now, everything that rests on it carries the comment \`${mark('Q-3', '')}\` in the code (\`left out\` instead of \`temporary\` where a part is missing), and it is neither a finding nor a reason to ask again. Nobody but the script changes ${code(QUESTIONS_FILE)}.`
    : '';
export const planBlock = (plan: string) => `## Feature plan\n\n${plan}${decisionsNote(plan)}`;
export const skillsBlock = (skills: string) => (skills ? `## Skills\n\n${skills}` : '');
export const diffBlock = (diff: string) => `## Changes against the main branch\n\n${diff}`;
export const findingsBlock = (title: string, f: Finding[]) => `## ${title}\n\n${json(f)}`;
export const responsesBlock = (r: AuthorResponse[]) => `## The author's response per finding\n\n${json(r)}`;
export const decisionsBlock = (d: Decision[]) => `## The judge's decisions\n\n${json(d)}`;
export type Earlier = { phase: Phase; round: number } & Pick<ImplementerOutput, 'summary' | 'responses'>;
export const historyBlock = (h: Earlier[]) => (h.length ? `## Earlier rounds\n\nWhat the implementer did in earlier sessions; the code is already in the working tree.\n\n${json(h)}` : '');
export const filesBlock = (paths: string[]) => (paths.length ? `## Changed files so far\n\n${paths.map((p) => `- ${code(p)}`).join('\n')}` : '');
export type Closed = { id: string; description: string; closed: string };
export const closedBlock = (c: Closed[]) =>
  c.length
    ? `## Closed findings\n\nYour findings from earlier rounds that are closed. Never give one of these ids to a new problem. Raise one again, under its own id, only if the problem is back in the code; never one the owner dismissed.\n\n${json(c)}`
    : '';
export const ownerBlock = (a: Answer[]) =>
  a.length
    ? '## Owner decisions\n\nThe owner answered the agents\' questions. An answer binds every agent and is not disputed as a finding; if it conflicts with a project rule, ask in `questions`.\n\n' +
      json(a.map(({ agent, question, answer }) => ({ agent, question, answer })))
    : '';

export const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');

// In every task: an open choice becomes a question and the agent stops at it.
const ASK = ' You never choose alone where the plan, the project rules or the owner decisions leave something unclear or open: do not do the part that depends on it, and return a question in `questions`.';
// The owner answered most questions before the debate and must not get them twice.
const NOT_TWICE = ` Then compare every question you are about to return with the plan's \`Decisions\`, the owner decisions and ${code(QUESTIONS_FILE)}, if they exist: leave out one that asks the same or nearly the same thing, also in other words.`;
const CHECK = 'At the end of the round run the check command from the Project block; the script runs the full verify after you. Do not commit.';
// Every round is a new session, so the blocks below are all the agent knows.
const NEW_SESSION = 'This is a new session: the blocks below hold everything decided so far, and the code is in the working tree.';

export const PREFLIGHT =
  '# Task\n\nBefore any line of code, read the plan below and, from the Project block, the rules, ADRs and protection table rows the plan touches. Write no code. In `questions` return everything unclear and every choice the plan and the project rules do not settle; empty if there is none.' + NOT_TWICE + ' Return JSON by the schema.';
export const IMPLEMENT =
  `# Task\n\nImplement the feature by the plan from the first message and the owner decisions. ${CHECK} Return JSON by the schema; \`responses\` is empty.` + ASK;
export const ANSWERED =
  '# Owner answers\n\nThe owner answered your questions (block below). Continue the task from the previous message by those answers and return JSON by the schema for the whole task.';
export const askBack = (q: Question, text: string) =>
  `# The owner asks back\n\nBefore answering your question, the owner asks you something about it. Answer only that, briefly and in plain words, from the code and the rules (read what you need). Do not go on with the task; your question stays open.\n\nYour question: ${q.question}\n${q.options.map((o) => `- ${o.label}: ${o.description}`).join('\n')}\n\nThe owner asks: ${text}`;
// The answer to a question the owner postponed, as the agents see it.
export const postponed = (id: string, now: string, leftOut: boolean) =>
  leftOut
    ? `Postponed as ${id}. Leave out everything that depends on it and do the rest completely. Where the part would go, leave the comment \`${mark(id, now)}\` on its own line.`
    : `Postponed as ${id}. For now holds: ${now}. Do the work completely by that, and at every place in the code that rests on it leave the comment \`${mark(id, now)}\` on its own line.`;
// Sent to a session the usage limit cut off; its task is already in the context.
export const CONTINUE =
  '# Continue\n\nThe usage limit interrupted you and has now reset. Continue the task from where you stopped, without repeating finished work, and give the whole answer in the form the task asks for.';
export const FIX =
  `# Task\n\n${NEW_SESSION} Fix every finding below or reject it with an argument; fix a red verify. ${CHECK} Return JSON by the schema, with a response for every \`id\`.` + ASK;
export const FIX_TOOLS =
  `# Task\n\n${NEW_SESSION} Below are the reports of the built-in \`/code-review\` and \`/security-review\`. Give every finding an \`id\` (\`CR-<n>\` or \`SR-<n>\`, in the order they appear) and fix it or reject it with an argument. ${CHECK} Return JSON by the schema.` + ASK;
export const FIX_VERIFY =
  `# Task\n\n${NEW_SESSION} Verify is red. Fix it, then run the verify command from the Project block again. Do not commit. Return JSON by the schema.` + ASK;
export const CRITIC_FIRST =
  '# Task\n\nAttack the implementation below (implementation phase, round 1). Return findings as JSON by the schema.' + ASK;
export const CRITIC_NEXT =
  `# Task\n\n${NEW_SESSION} New round: the implementer responded to your findings and changed the code. Check the fixes and the arguments, attack the current code, then return the current findings as JSON by the schema.` + ASK;
export const REVIEW_FIRST =
  '# Task\n\nReview phase, round 1. Review the implementation below from your angle and return findings as JSON by the schema.' + ASK;
export const REVIEW_NEXT =
  `# Task\n\n${NEW_SESSION} New review round: the author responded, the judge decided, the code changed. Review the current code and return the current findings as JSON by the schema.` + ASK;
export const JUDGE =
  '# Task\n\nDecide on every finding below (findings of both reviewers, the author\'s response, the current code). Return JSON by the schema, with a decision for every `id`.' + ASK;
export const commit = (types: string[], branch: string) =>
  `# Task\n\n${NEW_SESSION} The debate is done and verify is green. Propose the commit subject for all changes of the branch (\`${branch}\`) against the main branch: one line ${types.length ? `\`type(scope): description\` by Conventional Commits, in English, with a type from: ${types.join(', ')}; type and scope follow the branch name and the plan` : 'in the form that the project rules and \`git log\` use'}. Do not commit. Return JSON by the schema.` + ASK;

// Late answers: a short debate over what one answer changes.
export const lateBlock = (l: LateAnswer) =>
  `## The late answer\n\n- Question ${l.id}: ${l.question}\n- Held until now: ${l.now}\n- The owner's answer: ${l.answer}\n- Changes in the code the owner confirmed:\n${l.code.map((x) => `  - ${x}`).join('\n') || '  - none listed'}`;
export const LATE_FIX =
  `# Task\n\n${NEW_SESSION} The branch is finished, and now the owner answered a question that was open while it was built (block below). Change only what depends on that answer: code, tests and texts. Remove every comment that names the question's ID. ${CHECK} Return JSON by the schema; \`responses\` is empty.` + ASK;
export const CRITIC_LATE =
  `# Task\n\n${NEW_SESSION} The branch was already reviewed; after that the implementer applied one late answer of the owner (block below). Attack only that change: does the code follow the answer everywhere, does anything still rest on what held before, is a comment with the question's ID left. Return findings as JSON by the schema.` + ASK;
export const SECURITY_LATE =
  `# Task\n\n${NEW_SESSION} The branch was already reviewed; after that the implementer applied one late answer of the owner about a sensitive area (block below). Review only that change from your angle and return findings as JSON by the schema.` + ASK;

// Planning a branch. The rules for all of it are one text, which the skill reads too.
export const instructionsBlock = (text: string) => `## How a branch is planned\n\n${text}`;
export const roadmapBlock = (phase: string) => (phase ? `## This phase of the roadmap\n\n${phase}` : '');
export const taskBlock = (task: string) => `## What to plan\n\n${task}`;
export const openBlock = (open: OpenQuestion[]) =>
  open.length ? `## Open questions of the project\n\nFrom ${code(QUESTIONS_FILE)}. Do not ask them again. One with an answer and this branch must be applied by this branch, with its comments removed from the code.\n\n${json(open.map(({ id, question, branch, now, files, answer }) => ({ id, question, branch, now, files, answer })))}` : '';
export const notedBlock = (open: string[]) => (open.length ? `## What the planner left open\n\n${open.map((x) => `- ${x}`).join('\n')}` : '');
export const changedBlock = (paths: string[] | null) =>
  paths ? `## Changed since the plan was written\n\n${paths.map((p) => `- ${code(p)}`).join('\n')}` : '## Changed since the plan was written\n\nThe commit the plan was written on is not in this repo, so compare everything the plan names.';

export const SHARED =
  '# Task: shared decisions\n\nFind what must be the same in all branches of this phase of the roadmap and is not settled yet by the project rules, the decision records or the existing code: names, error codes, patterns. Return each as a question in `questions`. When the owner has answered, return the rules and records that write the final answers down, without the postponed ones; empty lists when there is nothing to settle. Return JSON by the schema.';
export const DRAFT =
  '# Task: draft\n\nWrite the draft of the plan for the branch below. `plan` holds only the sections the project asks for, without a title and without `Decisions`. `branch` is the name of the branch: the one given below, or your proposal in the form given there. In `open` list, one sentence each, what the plan leaves open; another agent turns it into questions for the owner, so return `questions` only for what stops you from writing any draft at all. Return JSON by the schema.';
export const PLAN_QUESTIONS =
  '# Task: questions before the debate\n\nYou will implement the draft below later, in another session. Now you only read: go through the draft, the project rules, the decision records and the code it touches as if you were writing it, step by step, and return in `questions` everything that would stop you or that you would have to choose. Empty if there is nothing.' + NOT_TWICE + ' Return JSON by the schema.';
export const PLAN_ATTACK =
  '# Task: questions before the debate\n\nThere is no code yet. Attack the draft below as you would attack the code written from it: edge cases it does not decide, rules it breaks or leaves open, data isolation, privacy, criteria nobody can test. The implementer already asked its questions, and the answers are below. Return no findings; return in `questions` only what the owner has to decide before the work starts. Empty if there is nothing.' + NOT_TWICE + ' Return JSON by the schema.';
export const FINAL =
  '# Task: final plan\n\nBring the draft in line with every answer of the owner. Change the rules, criteria and paths an answer touches and leave the rest as it is. Do not add a section with the answers, the script does that. If two answers contradict each other or a project rule, ask in `questions`. Return the whole plan in `plan`, as JSON by the schema.';
export const change = (text: string) => `# Task: change\n\nThe owner read it and wants a change: ${text}\n\nReturn the whole answer again with that change, as JSON by the schema.`;
export const invalid = (error: string) => `# Task: correct\n\nThe script cannot use your answer: ${error}\n\nReturn the whole answer again without that problem, as JSON by the schema.`;
export const COMPARE =
  '# Task: does the plan still fit\n\nThe plan below was written earlier and the code or the rules changed since. Read the changed files that matter to this plan and compare. `fits` is true when every rule, criterion and path of the plan still holds; then return the plan unchanged. Otherwise correct what the change itself settles, and ask in `questions` only about what no longer fits and has more than one solution. Do not reopen anything else. Return the whole plan in `plan`, as JSON by the schema.';
export const late = (e: OpenQuestion, answer: string, state: 'planned' | 'built' | 'merged') =>
  `# Task: a late answer\n\nThe owner answered a question that was open. Work out what it changes, and change nothing yourself.\n\n- Question ${e.id}: ${e.question}\n- Branch: ${e.branch}, ${{ planned: 'planned, not built yet', built: 'built, not merged yet', merged: 'already merged' }[state]}\n- Holds until now: ${e.now}\n- Files that carry its comment: ${e.files?.join(', ') || 'none'}\n- The owner's answer: ${answer}\n\n\`same\` is true when the answer means what already holds, so nothing has to change. Otherwise return: the whole \`plan\` with the rules, criteria and paths the answer changes${state === 'merged' ? ' (unchanged here, because its branch is finished)' : ''}; in \`rules\` the changes in the rule files; in \`code\` one sentence per change in the code${state === 'merged' ? '; in `branch` the name of a new branch for that change, in the form the project uses, and in `content` its one-line description for the roadmap' : ', and `branch` and `content` empty'}. Return JSON by the schema.`;
