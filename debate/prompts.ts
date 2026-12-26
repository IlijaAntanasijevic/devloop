import type { Answer, AuthorResponse, Decision, Finding, VerifyResult } from './types.ts';

const json = (v: unknown) => '```json\n' + JSON.stringify(v, null, 2) + '\n```';
const code = (x: string) => `\`${x}\``;
const list = (xs: string[]) => (xs.length ? xs.map(code).join(', ') : 'none');

type ProjectConfig = { mainBranch: string; verify: string; docs: { rules: string[]; protections: string; adr: string; locked: string[] } };

// What the agents know about the project; their own text stays generic.
export const projectText = (c: ProjectConfig) =>
  [
    `- Main branch: ${code(c.mainBranch)}; changes are against it.`,
    `- Verify (build, lint and tests): ${code(c.verify)}.`,
    `- Project rules: ${c.docs.rules.length ? list(c.docs.rules) : 'no separate files, the rules are in CLAUDE.md'}.`,
    `- Protection table (every row has a protection: a test, lint, ADR or ops checklist): ${c.docs.protections ? code(c.docs.protections) : 'none'}.`,
    `- ADRs: ${c.docs.adr ? code(c.docs.adr) : 'none'}.`,
    `- Locked paths (the implementer does not change them): ${list(c.docs.locked)}.`,
  ].join('\n');

export const projectBlock = (project: string) => (project ? `## Project\n\n${project}` : '');

export const verifyBlock = (v: VerifyResult) =>
  `## Verify: ${v.ok ? 'green' : 'RED'}\n\n\`\`\`text\n${v.output}\n\`\`\``;

export const planBlock = (plan: string) => `## Feature plan\n\n${plan}`;
export const skillsBlock = (skills: string) => (skills ? `## Skills\n\n${skills}` : '');
export const diffBlock = (diff: string) => `## Changes against the main branch\n\n${diff}`;
export const findingsBlock = (title: string, f: Finding[]) => `## ${title}\n\n${json(f)}`;
export const responsesBlock = (r: AuthorResponse[]) => `## The author's response per finding\n\n${json(r)}`;
export const decisionsBlock = (d: Decision[]) => `## The judge's decisions\n\n${json(d)}`;
export const ownerBlock = (a: Answer[]) =>
  a.length
    ? '## Owner decisions\n\nThe owner answered the agents\' questions. An answer binds every agent and is not disputed as a finding; if it conflicts with a project rule, ask in `questions`.\n\n' +
      json(a.map(({ agent, question, answer }) => ({ agent, question, answer })))
    : '';

export const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');

// In every task: an open choice becomes a question and the agent stops at it.
const ASK = ' You never choose alone where the plan, the project rules or the owner decisions leave something unclear or open: do not do the part that depends on it, and return a question in `questions`.';
const VERIFY = 'At the end of the round run the verify command from the Project block. Do not commit.';

export const PREFLIGHT =
  '# Task\n\nBefore any line of code, read the plan below and, from the Project block, the rules, ADRs and protection table rows the plan touches. Write no code. In `questions` return everything unclear and every choice the plan and the project rules do not settle; empty if there is none. Return JSON by the schema.';
export const IMPLEMENT =
  `# Task\n\nImplement the feature by the plan from the first message and the owner decisions. ${VERIFY} Return JSON by the schema; \`responses\` is empty.` + ASK;
export const ANSWERED =
  '# Owner answers\n\nThe owner answered your questions (block below). Continue the task from the previous message by those answers and return JSON by the schema for the whole task.';
export const FIX =
  `# Task\n\nFix every finding below or reject it with an argument; fix a red verify. ${VERIFY} Return JSON by the schema, with a response for every \`id\`.` + ASK;
export const FIX_TOOLS =
  `# Task\n\nBelow are the reports of the built-in \`/code-review\` and \`/security-review\`. Give every finding an \`id\` (\`CR-<n>\` or \`SR-<n>\`, in the order they appear) and fix it or reject it with an argument. ${VERIFY} Return JSON by the schema.` + ASK;
export const FIX_VERIFY =
  '# Task\n\nVerify is red. Fix it, then run the verify command from the Project block again. Do not commit. Return JSON by the schema.' + ASK;
export const CRITIC_FIRST =
  '# Task\n\nAttack the implementation below (implementation phase, round 1). Return findings as JSON by the schema.' + ASK;
export const CRITIC_NEXT =
  '# Task\n\nNew round: the implementer responded to your findings and changed the code. Check the fixes and the arguments, then return the current findings as JSON by the schema.' + ASK;
export const REVIEW_FIRST =
  '# Task\n\nReview phase, round 1. Review the implementation below from your angle and return findings as JSON by the schema.' + ASK;
export const REVIEW_NEXT =
  '# Task\n\nNew review round: the author responded, the judge decided, the code changed. Return the current findings as JSON by the schema.' + ASK;
export const JUDGE =
  '# Task\n\nDecide on every finding below (findings of both reviewers, the author\'s response, the current code). Return JSON by the schema, with a decision for every `id`.' + ASK;
export const commit = (types: string[], branch: string) =>
  `# Task\n\nThe debate is done and verify is green. Propose the commit subject for all changes of the branch against the main branch: one line \`type(scope): description\` by Conventional Commits, in English, with a type from: ${types.join(', ')}; type and scope follow the branch name (\`${branch}\`) and the plan. Do not commit. Return JSON by the schema.` + ASK;
