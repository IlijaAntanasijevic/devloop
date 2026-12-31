// The CLI calls them as `devloop:<name>`.
export type AgentName = 'implementer' | 'critic' | 'reviewer-security' | 'reviewer-arch' | 'judge';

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
export type Question = { question: string; options: { label: string; description: string }[] };

export type Answer = { phase: Phase; round: number; agent: AgentName; question: string; answer: string };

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
export type Profile = Record<AgentName | 'command', AgentConfig>;

export type Tokens = { input: number; cacheRead: number; cacheWrite: number; output: number };
// What one `claude` run used; from the CLI, `tokens` is the total of the session, like the cost. `context` is what each tool or command put into the context, in characters.
export type RunStats = { ms: number; effort: string; tokens: Tokens; context: Record<string, { calls: number; chars: number }> };
// Here cost and tokens are the run's own share.
export type CallLog = RunStats & { name: string; phase: Phase; round: number; model: string; costUsd: number };

// `resetsAt` in milliseconds.
export type Window = { percent: number; resetsAt: number; rejected: boolean };
export type Limits = { fiveHour?: Window; weekly?: Window };

export type Phase = 'implementation' | 'review' | 'tools' | 'done' | 'stopped';

// Phase names in the report and the status line.
export const PHASE: Record<Phase, string> = { implementation: 'Implementation', review: 'Review', tools: '/code-review and /security-review', done: 'Done', stopped: 'Stopped' };

export type RoundLog = {
  phase: Phase;
  round: number;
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
  profile: string;
  // The profile's table, fixed at the start; the switch to Opus changes it.
  agents: Profile;
  switched?: { round: number; from: string };
  branch: string;
  // Where the plan was read from, for the next steps after a done debate.
  planPath?: string;
  phase: Phase;
  round: number;
  // Session per agent, phase and round: the latest cumulative cost the CLI reported, skills and owner answers already sent.
  sessions: Record<string, { id: string; started: boolean; costUsd: number; tokens?: Tokens; skills: string[]; answers?: number }>;
  rounds: RoundLog[];
  calls: CallLog[];
  owner: OwnerDecision[];
  answers: Answer[];
  nextBudgetAskUsd: number;
  stopReason?: string;
};

// What the loop needs from the outside world; tests pass fakes, so the order of phases and rounds is tested code.
export type Deps = {
  callAgent(req: AgentCall): Promise<AgentReply>;
  verify(): Promise<VerifyResult>;
  diff(): Promise<string>;
  changedPaths(): Promise<string[]>;
  skillText(names: string[]): Promise<string>;
  ask(question: string, choices: Record<string, string>): Promise<string>;
  // The owner's answer to an agent's question; null means stop the debate. `n` of `total` is its place in the agent's batch.
  answer(agent: AgentName, q: Question, n: number, total: number): Promise<string | null>;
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
