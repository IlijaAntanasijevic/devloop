import type { Memory } from '../plan/memory.ts';

// The CLI calls them as `devloop:<name>`.
export type AgentName = 'implementer' | 'critic' | 'reviewer-security' | 'reviewer-arch' | 'judge' | 'planner' | 'docs-critic' | 'researcher' | 'note-taker';

export type Finding = {
  id: string;
  blocking: boolean;
  rules: string[];
  file: string;
  line: number;
  description: string;
  suggestion: string;
};

// An agent never chooses on its own: every open choice comes back as a question for the owner.
// The script's own questions have no `blocks`; those cannot be postponed.
export type Question = {
  question: string;
  options: { label: string; description: string }[];
  // The work cannot go on without the answer, and why it can or cannot.
  blocks?: boolean;
  why?: string;
  // Access, personal data, payments or deleting data; until the answer `strictest` holds.
  sensitive?: 'no' | 'access' | 'personal data' | 'payments' | 'deleting data';
  strictest?: string;
};

// How the work goes on without an answer.
export type Way = 'recommendation' | 'leave-out';
// The owner's reaction to a question: the answer in words, null to stop, a question back to the agent, or later.
export type Reply = string | null | { ask: string } | { later: true };

// `postponed` is the ID in docs/QUESTIONS.md; then `answer` says what holds for now.
export type Answer = { phase: Phase; round: number; agent: AgentName; question: string; answer: string; postponed?: string };

// A question the owner has not answered yet, saved so that a resume comes back to it. `talk` is what the owner asked back and the agent's answers.
export type Pending = { q: Question; n: number; total: number; deferred?: boolean; id?: string; talk?: string[] };

export type Review = { findings: Finding[]; summary: string; questions: Question[] };

export type AuthorResponse = { id: string; status: 'fixed' | 'rejected'; note: string };

export type ImplementerOutput = { summary: string; responses: AuthorResponse[]; questions: Question[] };

export type Decision = {
  id: string;
  verdict: 'upheld' | 'dismissed';
  blocking: boolean;
  duplicateOf: string;
  reason: string;
};

export type Judgement = { decisions: Decision[]; summary: string; questions: Question[] };

// The implementer's commit subject after a done debate.
export type CommitOutput = { message: string; questions: Question[] };

// `output` is the unchanged end of the output after a failure and empty after a pass; `log` is the full output, relative to the project.
export type VerifyResult = { ok: boolean; output: string; log?: string; ms?: number };

export type AgentConfig = { model: string; effort: string };
// One entry per agent; `command` is for /code-review and /security-review.
// The agents of a planning job run on the planning model and the note-taker on the judge's, so a profile does not name them.
type Planners = 'planner' | 'docs-critic' | 'researcher' | 'note-taker';
export type Profile = Record<Exclude<AgentName, Planners> | 'command', AgentConfig> & Partial<Record<Planners, AgentConfig>>;

export type Tokens = { input: number; cacheRead: number; cacheWrite: number; output: number };
// What one `claude` run used; from the CLI, `tokens` is the total of the session, like the cost. `context` is what each tool or command put into the context, in characters.
export type RunStats = { ms: number; effort: string; tokens: Tokens; context: Record<string, { calls: number; chars: number }> };
// Here cost and tokens are the run's own share.
export type CallLog = RunStats & { name: string; phase: Phase; round: number; model: string; costUsd: number };

// `resetsAt` in milliseconds.
export type Window = { percent: number; resetsAt: number; rejected: boolean };
export type Limits = { fiveHour?: Window; weekly?: Window };

// `planning` is the work before a debate; `late` is the short debate that applies an answer given after it.
export type Phase = 'planning' | 'implementation' | 'review' | 'tools' | 'late' | 'done' | 'stopped';

// Phase names in the report and the status line.
export const PHASE: Record<Phase, string> = { planning: 'Planning', late: 'Late answer', implementation: 'Implementation', review: 'Review', tools: '/code-review and /security-review', done: 'Done', stopped: 'Stopped' };

export type RoundLog = {
  phase: Phase;
  round: number;
  // The questions before the first line of code are settled.
  asked?: boolean;
  implementer?: ImplementerOutput;
  verify?: VerifyResult;
  critic?: Review;
  security?: Review;
  arch?: Review;
  judge?: Judgement;
  codeReview?: string;
  securityReview?: string;
  costAfterUsd?: number;
};

export type OwnerDecision = { phase: Phase; round: number; id: string; choice: 'round' | 'dismiss' | 'stop' | 'continue'; note: string };

export type State = {
  plan: string;
  // The Project block (rules, verify, main branch) and the limits are fixed at the start, so a resumed debate keeps them.
  project: string;
  maxRounds: number;
  budgetStepUsd: number;
  // The owner's choice for this run; a state from an older devloop has none.
  showCost?: boolean;
  // The short debate of a first version: no architecture reviewer, judge, /code-review and /security-review.
  mvp?: boolean;
  profile: string;
  // The profile's table, fixed at the start; the switch to Opus changes it.
  agents: Profile;
  switched?: { round: number; from: string };
  branch: string;
  // Where the plan was read from, for the next steps after a done debate.
  planPath?: string;
  phase: Phase;
  round: number;
  // Session per agent, phase and round: the latest cumulative cost the CLI reported, and what was already sent: skills, owner answers, the planner's introduction and a hash of the notes.
  sessions: Record<string, { id: string; started: boolean; costUsd: number; tokens?: Tokens; skills: string[]; answers?: number; intro?: boolean; notes?: string }>;
  rounds: RoundLog[];
  calls: CallLog[];
  owner: OwnerDecision[];
  answers: Answer[];
  // By session: the questions of an agent that still wait. An empty list means the answers are not sent back yet.
  pending?: Record<string, Pending[]>;
  nextBudgetAskUsd: number;
  stopReason?: string;
  planning?: Planning;
  late?: LateAnswer;
  // The first answers, which are in the rules or were already offered as notes.
  noted?: number;
};

// `done` holds the finished steps; `kept` the lines of Decisions the plan file already had; answers before `from` belong to the rules or an earlier plan.
// `project` writes the documents of a project from zero, `change` corrects them later, `idea` changes the idea behind them, and `step` is one step on its own, named by `task`; all four have `documents`.
export type Planning = { job: 'new' | 'compare' | 'late' | 'project' | 'change' | 'idea' | 'step'; task: string; roadmap: string; shared: boolean; done: string[]; open: string[]; kept: string[]; from: number; documents?: DocumentsWork };

// What a first version can do without. `area` and `inEnglish` are for the script, which refuses the minimum.
export type Postponed = { what: string; why: string; back: string; area: string; inEnglish: string };

// What the owner gave to start from: a file has no `parts`; of a folder the owner chose these, relative to it: a file, or `<folder>/**`.
export type Source = { path: string; parts?: string[] };
export type DocumentsWork = {
  // The owner's own words.
  idea: string;
  sources: Source[];
  // A small choice is a question of its own, or a marked proposal in the document.
  small: 'ask' | 'mark';
  // Whether similar products are looked up; then a part of the idea leaves the computer.
  similar: boolean;
  // The summary the owner accepted.
  understood: string;
  // What the researcher found, for the next step only.
  facts: string;
  // What the planner wants looked up, while the owner has not answered.
  terms?: string[];
  design?: 'static' | 'clickable' | 'skip';
  // A first version: what the owner already left for later, and for a change what comes back.
  mvp?: boolean;
  later?: Postponed[];
  back?: string[];
  // A document the owner still reads, so a stop does not lose it.
  // `chosen`: what waits and what stays is already decided.
  draft?: { step: string; out: unknown; chosen?: boolean };
  // The files devloop wrote, for the first commit.
  written: string[];
  // The corrections after docs-critic changed nothing, so it does not read again.
  settled?: boolean;
  // The project's skills the owner chose, while their texts are not accepted yet.
  skills?: SkillPlan[];
  // A change of the idea: what it touches, as the owner accepted it, and the built branches in it.
  affected?: string;
  merged?: string[];
  // The built branch that is not merged yet, and what its short debate changes in the code.
  unmerged?: string;
  code?: string[];
  sensitive?: boolean;
};

// A skill of the project: the paths whose work gets it, as a regex, and the agents that get it always.
export type SkillPlan = { name: string; covers: string; pattern: string; always: AgentName[] };

// `start` is the first round of this answer, because one branch can get several. Without an `id` the owner changed the idea and did not answer a question.
export type LateAnswer = { id: string; question: string; now: string; answer: string; code: string[]; sensitive: boolean; start: number };

// What the loop needs from the outside world; tests pass fakes, so the order of phases and rounds is tested code.
export type Deps = {
  callAgent(req: AgentCall): Promise<AgentReply>;
  verify(): Promise<VerifyResult>;
  diff(): Promise<string>;
  changedPaths(): Promise<string[]>;
  skillText(names: string[]): Promise<string>;
  ask(question: string, choices: Record<string, string>): Promise<string>;
  // `n` of `total` is the question's place in the agent's batch.
  answer(agent: AgentName | 'devloop', q: Question, n: number, total: number, talk?: string[]): Promise<Reply>;
  // The owner reads a whole text and accepts it (true), writes what to change, or stops (null).
  confirm(title: string, markdown: string): Promise<true | string | null>;
  // docs/QUESTIONS.md and what the owner remembered for the project.
  questions: {
    later(): Way | '';
    remember(way: Way): void;
    // Returns the ID; 'wait' is a blocking question the work stops at.
    add(q: Question, way: Way | 'strictest' | 'wait'): string;
    // The answer the owner wrote in the meantime, if any.
    answer(id: string): string;
    close(id: string): void;
  };
  // The notes of the owner; the same files go to every agent with its next call.
  memory: Memory;
  // The owner is away: every question that does not block goes on the list this way.
  away?(): Way | undefined;
  // The latest usage limits the CLI reported; empty before the first call.
  limits(): Limits;
  waitUntil(at: number, why: string): Promise<void>;
  // The owner asked for a pause; read before every step.
  paused?(): boolean;
  newId(): string;
  save(state: State): Promise<void>;
  log(line: string): void;
};

export type AgentCall = {
  agent: AgentName | 'command';
  // The agent, or the slash command itself; stays the same when the prompt of a retry changes.
  name: string;
  model: string;
  effort: string;
  prompt: string;
  sessionId: string;
  resume: boolean;
  schema?: object;
  // The implementer before the debate: it looks for questions and writes nothing.
  readOnly?: boolean;
  // What the owner gave outside the project; the agent may read exactly that.
  sources?: Source[];
  // The owner's notes, as text for the system prompt of a new session.
  notes?: string;
};

// `costUsd` is the CLI's total for the whole session, earlier resumed runs included.
export type AgentReply = { output: unknown; text: string; costUsd: number; run?: RunStats };

// The call failed or returned no JSON, never read as "no findings"; the CLI may still have created the session and spent money.
export class AgentError extends Error {
  sessionStarted = false;
  costUsd = 0;
  // A usage limit: the same step continues after the reset.
  limit = false;
  run?: RunStats;
}

// The owner ended the debate.
export class Stop extends Error {}
// The debate cannot go on now; the saved state continues from the same step later.
export class Pause extends Error {}
