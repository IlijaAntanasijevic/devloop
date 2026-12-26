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

export type VerifyResult = { ok: boolean; output: string };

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
  branch: string;
  phase: Phase;
  round: number;
  // Session per agent and phase: the latest cumulative cost the CLI reported, skills and owner answers already sent.
  sessions: Record<string, { id: string; started: boolean; costUsd: number; skills: string[]; answers?: number }>;
  rounds: RoundLog[];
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
  newId(): string;
  save(state: State): Promise<void>;
  log(line: string): void;
};

export type AgentCall = {
  agent: AgentName | 'command';
  prompt: string;
  sessionId: string;
  resume: boolean;
  schema?: object;
};

// `costUsd` is the CLI's total for the whole session, earlier resumed runs included.
export type AgentReply = { output: unknown; text: string; costUsd: number };

// The call failed or returned no JSON, never read as "no findings"; the CLI may still have created the session and spent money.
export class AgentError extends Error {
  sessionStarted = false;
  costUsd = 0;
}

export class Stop extends Error {}
