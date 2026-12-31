import { checkText } from './verify.ts';
import type { Answer, AuthorResponse, Decision, Finding, ImplementerOutput, Phase, VerifyResult } from './types.ts';

const json = (v: unknown) => '```json\n' + JSON.stringify(v, null, 2) + '\n```';
const code = (x: string) => `\`${x}\``;
const list = (xs: string[]) => (xs.length ? xs.map(code).join(', ') : 'none');

type ProjectConfig = { mainBranch: string; docs: { rules: string[]; protections: string; adr: string; locked: string[] } };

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
  ].join('\n');

export const projectBlock = (project: string) => (project ? `## Project\n\n${project}` : '');

export const verifyBlock = (v: VerifyResult) =>
  v.ok ? '## Verify: green' : `## Verify: RED\n\n\`\`\`text\n${checkText('verify', v)}\n\`\`\``;

export const planBlock = (plan: string) => `## Feature plan\n\n${plan}`;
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
const CHECK = 'At the end of the round run the check command from the Project block; the script runs the full verify after you. Do not commit.';
// Every round is a new session, so the blocks below are all the agent knows.
const NEW_SESSION = 'This is a new session: the blocks below hold everything decided so far, and the code is in the working tree.';

export const PREFLIGHT =
  '# Task\n\nBefore any line of code, read the plan below and, from the Project block, the rules, ADRs and protection table rows the plan touches. Write no code. In `questions` return everything unclear and every choice the plan and the project rules do not settle; empty if there is none. Return JSON by the schema.';
export const IMPLEMENT =
  `# Task\n\nImplement the feature by the plan from the first message and the owner decisions. ${CHECK} Return JSON by the schema; \`responses\` is empty.` + ASK;
export const ANSWERED =
  '# Owner answers\n\nThe owner answered your questions (block below). Continue the task from the previous message by those answers and return JSON by the schema for the whole task.';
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
