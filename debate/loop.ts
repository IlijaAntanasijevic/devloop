import * as P from './prompts.ts';
import { askBackSchema, commitSchema, implementerSchema, judgeSchema, questionsSchema, reviewSchema } from './schemas.ts';
import { checkSubject } from '../checks/commits.mjs';
import { DEFAULTS } from '../checks/config.mjs';
import { nowText } from '../plan/questions.ts';
import { dateTime, limitsText } from './limits.ts';
import { skillNames } from './skills.ts';
import type { SkillsConfig } from './skills.ts';
import { AgentError, PHASE, Pause, Stop } from './types.ts';
import type {
  AgentName, CommitOutput, Deps, Finding, ImplementerOutput, Judgement, LateAnswer, Limits, Pending, Phase, Profile, Question, Review, RoundLog, RunStats, State, Tokens, Way,
} from './types.ts';

type Start = { project?: string; mvp?: boolean; maxRounds?: number; budgetStepUsd?: number; profile?: string; agents?: Profile };

// No new agent call above this share of a usage limit.
const LIMIT_PERCENT = 90;
// Rounds of a short debate before the owner decides.
const MVP_ROUNDS = 2;
// The limit is not always open again in the second the CLI names.
const RESET_MARGIN_MS = 30_000;
const RETRY_MS = 15 * 60_000;
// A cheaper implementer with blocking findings after this many critic rounds is stuck.
const SWITCH_AFTER_ROUND = 2;

export function newState(plan: string, branch: string, o: Start = {}): State {
  const { mvp = false, budgetStepUsd = DEFAULTS.debate.budgetStepUsd, project = '', profile = 'max', agents = DEFAULTS.debate.profiles.max } = o;
  const maxRounds = Math.min(o.maxRounds ?? DEFAULTS.debate.maxRounds, mvp ? MVP_ROUNDS : Infinity);
  return { plan, project, ...(mvp && { mvp }), maxRounds, budgetStepUsd, profile, agents: structuredClone(agents), branch, phase: 'implementation', round: 1, sessions: {}, rounds: [], calls: [], owner: [], answers: [], nextBudgetAskUsd: budgetStepUsd };
}

export const totalCost = (s: State) => Object.values(s.sessions).reduce((sum, x) => sum + x.costUsd, 0);
export const costText = (s: State) => (s.showCost ? `$${totalCost(s).toFixed(2)}` : '');

// Steps of a round that ends clean; review with findings adds the author's fix, verify and the judge.
const IMPLEMENTATION_STEPS: (keyof RoundLog)[] = ['implementer', 'verify', 'critic'];
const REVIEW_STEPS: (keyof RoundLog)[] = ['security', 'arch'];
const REVIEW_FIX_STEPS: (keyof RoundLog)[] = ['security', 'arch', 'implementer', 'verify', 'judge'];
const TOOLS_STEPS: (keyof RoundLog)[] = ['codeReview', 'securityReview', 'implementer', 'verify'];
const TOOLS_NEXT_STEPS: (keyof RoundLog)[] = ['implementer', 'verify'];
// The short debate. The steps are fixed here and not in the config, so the minimum cannot be turned off: verify, the critic and the security reviewer.
const MVP_REVIEW_STEPS: (keyof RoundLog)[] = ['security'];
const MVP_FIX_STEPS: (keyof RoundLog)[] = ['security', 'implementer', 'verify'];
const STEP_KEYS = [...new Set([...IMPLEMENTATION_STEPS, ...REVIEW_FIX_STEPS, ...TOOLS_STEPS])];
export const PLANNING_STEPS = ['shared', 'draft', 'implementer', 'critic', 'plan', 'accept'];
export const PROJECT_STEPS = ['tell', 'check', 'business', 'rules', 'architecture', 'design', 'protections', 'roadmap', 'last look', 'setup', 'skills', 'start', 'commit'];
export const IDEA_STEPS = ['tell', 'affected', 'edits', 'last look'];

// Done steps against the fewest still ahead if every step from now ends clean.
export function progress(s: State): { done: number; remaining: number; percent: number } {
  if (s.planning) {
    const steps = s.planning.job === 'project' ? PROJECT_STEPS : s.planning.job === 'idea' ? IDEA_STEPS : PLANNING_STEPS.filter((k) => k !== 'shared' || s.planning!.shared);
    const done = steps.filter((k) => s.phase === 'done' || s.planning!.done.includes(k)).length;
    return { done, remaining: steps.length - done, percent: Math.floor((100 * done) / steps.length) };
  }
  const done = s.rounds.reduce((n, r) => n + STEP_KEYS.filter((k) => r[k] !== undefined).length, 0);
  const log = s.rounds.find((r) => r.phase === s.phase && r.round === s.round);
  const left = (steps: (keyof RoundLog)[]) => steps.filter((k) => log?.[k] === undefined).length;
  const [look, fix, after] = s.mvp ? [MVP_REVIEW_STEPS, MVP_FIX_STEPS, 0] : [REVIEW_STEPS, REVIEW_FIX_STEPS, TOOLS_STEPS.length];
  let remaining = 0;
  if (s.phase === 'implementation') remaining = left(IMPLEMENTATION_STEPS) + look.length + after;
  if (s.phase === 'review') {
    const findings = [...(log?.security?.findings ?? []), ...(log?.arch?.findings ?? [])].filter((f) => !dismissed(s, f.id));
    remaining = left(log?.security && (s.mvp || log.arch) && findings.length ? fix : look) + after;
  }
  if (s.phase === 'tools') remaining = left(s.round === 1 ? TOOLS_STEPS : TOOLS_NEXT_STEPS);
  if (s.phase === 'late') remaining = left(s.late!.sensitive ? [...IMPLEMENTATION_STEPS, 'security'] : IMPLEMENTATION_STEPS);
  return { done, remaining, percent: Math.floor((100 * done) / (done + remaining || 1)) };
}

// The rounds of a late answer go on after the earlier ones, so their sessions and findings stay apart.
export const roundIn = (s: State) => (s.phase === 'late' ? s.round - s.late!.start + 1 : s.round);

// One line per step, and the answer to the owner's Enter while no question waits.
export function statusLine(s: State, key: string, limits: Limits = {}): string {
  const { done, remaining, percent } = progress(s);
  const n = roundIn(s);
  const round = s.phase === 'planning' ? '' : s.phase === 'tools' ? `, round ${n}` : n <= s.maxRounds ? `, round ${n} of at most ${s.maxRounds}` : `, round ${n}, extra`;
  return [`[${percent}%] ${PHASE[s.phase]}${round}: ${key} · step ${done + 1}, at least ${remaining - 1} left`, costText(s), limitsText(limits)].filter(Boolean).join(' · ');
}

export type Ctx = { state: State; planPaths: string[]; deps: Deps; skills: SkillsConfig; gateLock: Promise<void>; weeklyAsked?: boolean };

export function context(state: State, planPaths: string[], deps: Deps, skills: SkillsConfig): Ctx {
  // Cut off before its first answer: the CLI may already know the id and would refuse it.
  for (const [key, s] of Object.entries(state.sessions)) if (!s.started) delete state.sessions[key];
  return { state, planPaths, deps, skills, gateLock: Promise.resolve() };
}

// Puts a finished debate back to work for one late answer; its report, costs and earlier rounds stay.
export function startLate(state: State, late: Omit<LateAnswer, 'start'>): State {
  const start = Math.max(0, ...state.rounds.filter((r) => r.phase === 'late').map((r) => r.round)) + 1;
  return Object.assign(state, { phase: 'late', round: start, late: { ...late, start }, stopReason: undefined });
}

// Goes on from a finished short debate with the steps it skipped. What the security reviewer already passed is not looked at again, until something changes.
export function startFull(state: State, maxRounds: number): State {
  const last = Math.max(0, ...state.rounds.filter((r) => r.phase === 'review').map((r) => r.round));
  state.rounds.push({ phase: 'review', round: last + 1, security: { findings: [], summary: 'Reviewed in the short debate.', questions: [] } });
  return Object.assign(state, { phase: 'review', round: last + 1, mvp: undefined, maxRounds: last + maxRounds, stopReason: undefined });
}

// Runs from wherever the saved state stopped; every finished step is saved, so a crash repeats at most one step.
export async function runDebate(state: State, planPaths: string[], deps: Deps, skills: SkillsConfig = DEFAULTS.skills): Promise<State> {
  const c = context(state, planPaths, deps, skills);
  try {
    if (state.phase === 'implementation') await implementation(c, 'implementation');
    if (state.phase === 'review') await review(c);
    if (state.phase === 'tools') await tools(c);
    if (state.phase === 'late') await implementation(c, 'late');
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    state.phase = 'stopped';
    state.stopReason = e.message;
  }
  await deps.save(state);
  return state;
}

function roundLog(c: Ctx, phase: Phase, round: number): RoundLog {
  let log = c.state.rounds.find((r) => r.phase === phase && r.round === round);
  if (!log) c.state.rounds.push((log = { phase, round }));
  return log;
}

// A late answer starts with a new critic, whose ids may repeat the dismissed ones of the debate before it.
const dismissed = (s: State, id: string) =>
  s.owner.some((o) => o.id === id && o.choice === 'dismiss' && (s.phase !== 'late' || (o.phase === 'late' && o.round >= s.late!.start)));

// The first message of a session carries the project facts next to the plan.
export const planWithProject = (s: State) => P.join(P.projectBlock(s.project), s.plan && P.planBlock(s.plan));

async function step<T>(c: Ctx, log: RoundLog, key: keyof RoundLog, run: () => Promise<T>): Promise<T> {
  if (log[key] === undefined) {
    // Only between steps, so parallel reviewers both finish and nothing paid for is lost.
    if (c.deps.paused?.()) throw new Pause('you paused it');
    c.deps.log(statusLine(c.state, key, c.deps.limits()));
    (log as Record<string, unknown>)[key] = await run();
    log.costAfterUsd = totalCost(c.state);
    await c.deps.save(c.state);
  }
  return log[key] as T;
}

// Every round is a new session, so its context stays small; only questions and retries go back into the same one.
export const sessionKey = (s: State, agent: AgentName) => `${agent}-${s.phase}-${s.round}`;

// Skills not yet sent in this session; implementer and critic add them by path as the diff grows.
export async function newSkills(c: Ctx, agent: AgentName, changed?: string[]): Promise<string> {
  const paths = [...c.planPaths, ...(changed ?? (await c.deps.changedPaths()))];
  const s = session(c, sessionKey(c.state, agent));
  const names = skillNames(c.skills, agent, paths).filter((n) => !s.skills.includes(n));
  s.skills.push(...names);
  return P.skillsBlock(names.length ? await c.deps.skillText(names) : '');
}

// What a new implementer session needs from the earlier ones, next to its task. Owner answers are added in call().
async function handoff(c: Ctx): Promise<string> {
  const { state } = c;
  const changed = await c.deps.changedPaths();
  const last = state.rounds.findLast((r) => r.verify)?.verify;
  const earlier = state.rounds.flatMap(({ phase, round, implementer: i }) =>
    i ? [{ phase, round, summary: i.summary, responses: i.responses.filter((r) => !dismissed(state, r.id)) }] : []);
  return P.join(planWithProject(state), await newSkills(c, 'implementer', changed), P.historyBlock(earlier), P.filesBlock(changed), last && !last.ok ? P.verifyBlock(last) : '');
}

// The findings of a critic or reviewer from the previous round that are still open, and all its closed ones, so a new session neither repeats them nor reuses their ids.
function ownFindings(c: Ctx, key: 'critic' | 'security' | 'arch'): string {
  const { state } = c;
  const isLate = state.phase === 'late';
  const earlier = state.rounds.filter((r) => (r.phase === state.phase ? r.round < state.round : isLate));
  const last = isLate && roundIn(state) === 1 ? undefined : earlier.at(-1);
  const open = (last?.[key]?.findings ?? []).filter((f) => !dismissed(state, f.id));
  const closed = new Map<string, P.Closed>();
  for (const r of earlier) {
    for (const f of r[key]?.findings ?? []) {
      if (open.some((o) => o.id === f.id)) continue;
      const verdict = r.judge?.decisions.find((d) => d.id === f.id && d.verdict === 'dismissed');
      closed.set(f.id, { id: f.id, description: f.description, closed: dismissed(state, f.id) ? 'dismissed by the owner' : verdict ? `dismissed by the judge: ${verdict.reason}` : 'fixed or withdrawn' });
    }
  }
  return P.join(P.findingsBlock('Your findings from the previous round', open), P.closedBlock([...closed.values()]));
}

export function session(c: Ctx, key: string) {
  return (c.state.sessions[key] ??= { id: c.deps.newId(), started: false, costUsd: 0, skills: [] });
}

export async function call<T>(c: Ctx, agent: AgentName | 'command', key: string, prompt: string, schema?: object): Promise<{ output: T; text: string }> {
  const s = session(c, key);
  const { phase, round } = c.state;
  const name = agent === 'command' ? prompt : agent;
  const { model, effort } = c.state.agents[agent] ?? c.state.agents.judge;
  const book = (costUsd: number, run?: RunStats) => {
    if (run) {
      const before = s.tokens;
      const own = (k: keyof Tokens) => Math.max(0, run.tokens[k] - (before?.[k] ?? 0));
      const tokens = { input: own('input'), cacheRead: own('cacheRead'), cacheWrite: own('cacheWrite'), output: own('output') };
      c.state.calls.push({ name, phase, round, model, ...run, tokens, costUsd: Math.max(0, costUsd - s.costUsd) });
      // A run that failed before its first event reports nothing.
      if (run.tokens.output) s.tokens = run.tokens;
    }
    s.costUsd = Math.max(s.costUsd, costUsd);
  };
  // Owner answers this session has not seen yet go to every agent. A slash command takes no extra text, nothing about the project may reach the researcher, who is on the internet, and the note-taker has them in its task.
  const seen = c.state.answers.length;
  const told = agent !== 'command' && agent !== 'researcher' && agent !== 'note-taker';
  if (told) prompt = P.join(prompt, P.ownerBlock(c.state.answers.slice(s.answers ?? 0)));
  for (;;) {
    // Asked before the call, so a stop never throws away an answer already paid for.
    // Serialized: the two parallel reviewers must not ask twice (or call after a stop).
    const turn = c.gateLock.then(() => limitGate(c)).then(() => budget(c));
    c.gateLock = turn.catch(() => undefined);
    await turn;
    try {
      const reply = await c.deps.callAgent({ agent, name, model, effort, prompt, sessionId: s.id, resume: s.started, schema, ...(phase === 'planning' && { readOnly: true }), ...(agent === 'planner' && { sources: c.state.planning?.documents?.sources }) });
      s.started = true;
      book(reply.costUsd, reply.run);
      if (told) s.answers = seen;
      return { output: reply.output as T, text: reply.text };
    } catch (e) {
      if (!(e instanceof AgentError)) throw e;
      s.started ||= e.sessionStarted;
      book(e.costUsd, e.run);
      await c.deps.save(c.state);
      if (e.limit) {
        // With a known reset the gate waits before the next try, or leaves at the weekly limit.
        const known = openLimit(c);
        if (!known && /week/i.test(e.message)) throw new Pause(e.message);
        if (!known) await c.deps.waitUntil(Date.now() + RETRY_MS, `${e.message}. The reset time is unknown, trying again later`);
        if (s.started) prompt = P.CONTINUE;
        continue;
      }
      // No JSON is a failed call, never an empty list of findings.
      const a = await c.deps.ask(`${agent} did not return a valid answer: ${e.message}`, { r: 'retry the call', s: 'stop' });
      if (a === 's') throw new Stop(`${agent} did not return an answer`);
    }
  }
}

// The agent stops at an open choice: nothing else runs until the owner answers, and the answers go back to the same session.
export async function consult<T extends { questions: Question[] }>(c: Ctx, agent: AgentName, prompt: string, schema: object): Promise<T> {
  const key = sessionKey(c.state, agent);
  const pending = (c.state.pending ??= {});
  // After a resume the questions that still wait come first, without a new call.
  let out = pending[key] ? undefined : (await call<T>(c, agent, key, prompt, schema)).output;
  while (!out || out.questions.length) {
    if (out) {
      const total = out.questions.length;
      pending[key] = out.questions.map((q, i) => ({ q, n: i + 1, total }));
      await c.deps.save(c.state);
    }
    // Saved questions can outlive their session, as in a plan continued on another computer; then the whole task goes again.
    const next = session(c, key).started ? P.ANSWERED : prompt;
    await settle(c, agent, key, pending[key]);
    out = (await call<T>(c, agent, key, next, schema)).output;
    delete pending[key];
  }
  return out;
}

// What `later` does with a question that does not block, unless the project already has a rule for it.
async function chooseWay({ deps }: Ctx): Promise<Way> {
  const known = deps.questions.later();
  if (known) return known;
  const a = await deps.ask('How does the work go on until you answer?', {
    r: 'for now by the recommendation',
    o: 'leave that part out',
    a: 'always by the recommendation in this project',
    x: 'always leave that part out in this project',
  });
  const way = a === 'r' || a === 'a' ? 'recommendation' : 'leave-out';
  if (a === 'a' || a === 'x') deps.questions.remember(way);
  return way;
}

// The questions of one batch, one by one. Every answer is saved at once, so leaving in the middle loses none.
export async function settle(c: Ctx, agent: AgentName, key: string, items: Pending[]) {
  const { state, deps } = c;
  const inDocuments = !!state.planning?.documents;
  while (items.length) {
    const it = items[0];
    const { q } = it;
    const record = (answer: string, postponed?: string) => {
      items.shift();
      state.answers.push({ phase: state.phase, round: state.round, agent, question: q.question, answer, ...(postponed && { postponed }) });
      return deps.save(state);
    };
    const inFile = it.id && deps.questions.answer(it.id);
    const way = q.blocks === false ? deps.away?.() : undefined;
    const a = inFile || (way ? { later: true as const } : await deps.answer(agent, q, it.n, it.total, it.talk));
    if (a === null) throw new Stop(`the owner stopped at a question from ${agent}`);
    if (typeof a === 'string') {
      await record(a);
      if (it.id) deps.questions.close(it.id);
    } else if ('ask' in a) {
      const prompt = P.join(P.askBack(q, a.ask), session(c, key).started ? '' : planWithProject(state));
      const { output } = await call<{ answer: string }>(c, agent, key, prompt, askBackSchema);
      it.talk = [...(it.talk ?? []), `You: ${a.ask}`, `${agent}: ${output.answer}`];
      await deps.save(state);
    } else if (q.blocks === false) {
      // A remembered choice does not count here: the strictest variant holds until the owner answers.
      const how = q.sensitive && q.sensitive !== 'no' ? 'strictest' : (way ?? (await chooseWay(c)));
      const id = deps.questions.add(q, how);
      const now = nowText(q, how, state.phase);
      await record(inDocuments ? P.openInDocuments(id, now) : P.postponed(id, now, how === 'leave-out'), id);
    } else if (items.length > 1 && !it.deferred) {
      it.deferred = true;
      items.push(items.shift()!);
    } else if (inDocuments) {
      // It holds only the part of the documents that needs it, and later the branches that do.
      const id = deps.questions.add(q, 'wait');
      await record(P.openInDocuments(id, ''), id);
    } else {
      // Everything left blocks: it goes on the list, and a resume comes back to it.
      for (const x of items) {
        x.id ??= deps.questions.add(x.q, 'wait');
        x.deferred = false;
      }
      await deps.save(state);
      throw new Pause(`${items.length === 1 ? 'a question that blocks the work waits' : `${items.length} questions that block the work wait`} for your answer${items[0].id ? ` (${items.map((x) => x.id).join(', ')})` : ''}`);
    }
  }
}

// After a done debate a new implementer session proposes the commit subject from the handoff; checked like the commit-msg hook.
// One retry with the error; a second bad subject goes to the owner as it is.
export async function commitMessage(state: State, deps: Deps, git = DEFAULTS.git): Promise<{ message: string; error: string | null }> {
  const c: Ctx = { state, planPaths: [], deps, skills: { base: {}, byPath: [] }, gateLock: Promise.resolve() };
  const task = P.commit(git.commitTypes, state.branch);
  let prompt = P.join(task, await handoff(c));
  for (let attempt = 1; ; attempt++) {
    const { message } = await consult<CommitOutput>(c, 'implementer', prompt, commitSchema);
    const error = checkSubject(message, git);
    if (!error || attempt === 2) {
      await deps.save(state);
      return { message, error };
    }
    prompt = P.join(task, `## Message check\n\n"${message}": ${error}`);
  }
}

const openLimit = (c: Ctx) => {
  const { fiveHour, weekly } = c.deps.limits();
  return [fiveHour, weekly].some((w) => w?.rejected && w.resetsAt > Date.now());
};

// Runs before every call: waits out the 5-hour limit, and saves and leaves at the weekly one, whose reset is days away.
async function limitGate(c: Ctx) {
  const { fiveHour, weekly } = c.deps.limits();
  // The commit message after a done debate is a small step.
  const near = (w: Limits['weekly']) => w && w.resetsAt > Date.now() && (w.rejected || (w.percent >= LIMIT_PERCENT && c.state.phase !== 'done'));
  if (weekly && near(weekly)) {
    const at = `it resets ${dateTime(weekly.resetsAt)}`;
    if (weekly.rejected) throw new Pause(`the weekly usage limit is reached; ${at}`);
    if (!c.weeklyAsked) {
      const a = await c.deps.ask(`The weekly usage limit is at ${weekly.percent}%; ${at}. Continue?`, { y: 'yes, use the rest', n: 'no, save and exit' });
      if (a !== 'y') throw new Pause(`the weekly usage limit is at ${weekly.percent}%; ${at}`);
      c.weeklyAsked = true;
    }
  }
  if (fiveHour && near(fiveHour)) {
    await c.deps.waitUntil(fiveHour.resetsAt + RESET_MARGIN_MS, fiveHour.rejected ? 'The 5-hour usage limit is reached' : `The 5-hour usage limit is at ${fiveHour.percent}%`);
  }
}

async function budget(c: Ctx) {
  if (c.state.stopReason) throw new Stop(c.state.stopReason);
  const total = totalCost(c.state);
  if (total < c.state.nextBudgetAskUsd) return;
  // With the cost hidden the steps still pass, so turning it on later does not ask about the past.
  if (c.state.showCost) {
    const a = await c.deps.ask(`The estimated cost of this feature is $${total.toFixed(2)}. Continue?`, { y: 'yes, continue', n: 'no, stop' });
    c.state.owner.push({ phase: c.state.phase, round: c.state.round, id: 'budget', choice: a === 'y' ? 'continue' : 'stop', note: `$${total.toFixed(2)}` });
    if (a !== 'y') throw new Stop((c.state.stopReason = `budget: $${total.toFixed(2)}`));
  }
  while (c.state.nextBudgetAskUsd <= total) c.state.nextBudgetAskUsd += c.state.budgetStepUsd;
  await c.deps.save(c.state);
}

// Unresolved after the round limit: the owner decides per finding. Returns true for another round.
async function dispute(c: Ctx, items: { id: string; text: string }[], verifyOk: boolean): Promise<boolean> {
  const { phase, round } = c.state;
  let again = false;
  if (!verifyOk) {
    const a = await c.deps.ask(`Round ${round} (${phase}): verify is still red.`, { r: 'one more round', s: 'stop' });
    c.state.owner.push({ phase, round, id: 'verify', choice: a === 'r' ? 'round' : 'stop', note: '' });
    if (a !== 'r') throw new Stop('verify is red');
    again = true;
  }
  for (const it of items) {
    const a = await c.deps.ask(`Round ${round} (${phase}), unresolved finding ${it.id}: ${it.text}`, { r: 'one more round', d: 'dismiss', s: 'keep it blocking, stop' });
    const choice = a === 'r' ? 'round' : a === 'd' ? 'dismiss' : 'stop';
    c.state.owner.push({ phase, round, id: it.id, choice, note: '' });
    if (choice === 'stop') throw new Stop(`finding ${it.id} stays blocking`);
    if (choice === 'round') again = true;
  }
  await c.deps.save(c.state);
  return again;
}

async function nextRoundOrPhase(c: Ctx, blocking: { id: string; text: string }[], verifyOk: boolean, next: Phase) {
  if (verifyOk && blocking.length === 0) return enter(c, next);
  if (roundIn(c.state) >= c.state.maxRounds && !(await dispute(c, blocking, verifyOk))) return enter(c, next);
  c.state.round++;
  await c.deps.save(c.state);
}

// Stays for the rest of the debate: the state keeps the changed table.
function switchToOpus(c: Ctx) {
  const { state } = c;
  const { model } = state.agents.implementer;
  if (roundIn(state) < SWITCH_AFTER_ROUND || !/sonnet|haiku/i.test(model)) return;
  state.agents.implementer = { ...state.agents.implementer, model: 'opus' };
  state.switched = { round: state.round, from: model };
  c.deps.log(`Round ${state.round} still has blocking findings: the implementer switches from ${model} to opus until the end of this debate.`);
}

async function enter(c: Ctx, phase: Phase) {
  c.state.phase = phase;
  c.state.round = 1;
  await c.deps.save(c.state);
}

// The loop of the implementer and the critic. A late answer uses it too: it starts from finished code, looks only at that change and ends the debate.
async function implementation(c: Ctx, phase: 'implementation' | 'late') {
  const { state, deps } = c;
  const isLate = phase === 'late';
  while (state.phase === phase) {
    const r = state.round;
    const log = roundLog(c, phase, r);
    const prev = roundIn(state) > 1 ? roundLog(c, phase, r - 1) : undefined;
    const about = isLate ? P.lateBlock(state.late!) : '';

    await step(c, log, 'implementer', async () => {
      if (prev) {
        const open = [...prev.critic!.findings, ...(prev.security?.findings ?? [])].filter((f) => !dismissed(state, f.id));
        const prompt = P.join(P.FIX, await handoff(c), about, P.findingsBlock(isLate ? 'Findings on the change' : 'Findings of the critic', open));
        return consult<ImplementerOutput>(c, 'implementer', prompt, implementerSchema);
      }
      if (isLate) return consult<ImplementerOutput>(c, 'implementer', P.join(P.lateFix(state.late!), await handoff(c), about), implementerSchema);
      // Questions before the first line of code.
      if (!log.asked) {
        await consult(c, 'implementer', P.join(P.PREFLIGHT, planWithProject(state), await newSkills(c, 'implementer')), questionsSchema);
        log.asked = true;
        await deps.save(state);
      }
      return consult<ImplementerOutput>(c, 'implementer', P.IMPLEMENT, implementerSchema);
    });
    const verify = await step(c, log, 'verify', () => deps.verify());
    const look = async (agent: AgentName, key: 'critic' | 'security', first: string) =>
      P.join(
        prev ? P.CRITIC_NEXT : first,
        planWithProject(state),
        about,
        await newSkills(c, agent),
        prev || isLate ? ownFindings(c, key) : '',
        prev ? P.responsesBlock(log.implementer!.responses) : '',
        P.diffBlock(await deps.diff()),
        P.verifyBlock(verify),
      );
    const critic = await step(c, log, 'critic', async () => consult<Review>(c, 'critic', await look('critic', 'critic', isLate ? P.criticLate(state.late!) : P.CRITIC_FIRST), reviewSchema));
    const security = isLate && state.late!.sensitive
      ? await step(c, log, 'security', async () => consult<Review>(c, 'reviewer-security', await look('reviewer-security', 'security', P.SECURITY_LATE), reviewSchema))
      : undefined;

    const blocking = [...critic.findings, ...(security?.findings ?? [])].filter((f) => f.blocking && !dismissed(state, f.id)).map(item);
    if (blocking.length || !verify.ok) switchToOpus(c);
    await nextRoundOrPhase(c, blocking, verify.ok, isLate ? 'done' : 'review');
  }
}

async function review(c: Ctx) {
  const { state, deps } = c;
  // The rest of a short debate that ran on another computer: its checks are not here.
  if (!state.rounds.some((x) => x.verify)) await step(c, roundLog(c, 'implementation', 1), 'verify', () => deps.verify());
  while (state.phase === 'review') {
    const r = state.round;
    const log = roundLog(c, 'review', r);
    const prev = r > 1 ? roundLog(c, 'review', r - 1) : undefined;

    if (!log.security || !(log.arch || state.mvp)) {
      const diff = P.diffBlock(await deps.diff());
      // Reviewers get the green verify that let the review start, or the one from the previous review round.
      const lastVerify = P.verifyBlock(state.rounds.findLast((x) => x.verify)!.verify!);
      const reviewer = async (agent: AgentName, key: 'security' | 'arch') =>
        step(c, log, key, async () => {
          // After a short debate the architecture reviewer looks for the first time in a later round.
          const again = prev?.[key] && prev;
          const prompt = P.join(
            !again ? P.REVIEW_FIRST : again.judge ? P.REVIEW_NEXT : P.REVIEW_MVP,
            planWithProject(state),
            await newSkills(c, agent),
            again ? P.join(ownFindings(c, key), P.responsesBlock(again.implementer?.responses ?? []), again.judge ? P.decisionsBlock(again.judge.decisions) : '') : '',
            diff,
            lastVerify,
          );
          return consult<Review>(c, agent, prompt, reviewSchema);
        });
      // Both reviewers are read-only, so they run side by side.
      await Promise.all([reviewer('reviewer-security', 'security'), ...(state.mvp ? [] : [reviewer('reviewer-arch', 'arch')])]);
    }
    const open = () => [...log.security!.findings, ...(log.arch?.findings ?? [])].filter((f) => !dismissed(state, f.id));
    const blocks = () => open().filter((f) => f.blocking).map(item);
    // Without a judge the same reviewer looks at the answer in the next round, and after the last one the owner decides.
    if (state.mvp && r >= state.maxRounds && !log.implementer && blocks().length) await dispute(c, blocks(), true);
    const findings = open();
    // Nothing runs after the review of a short debate, so a red verify is fixed here.
    if (findings.length === 0 && (!state.mvp || state.rounds.findLast((x) => x.verify)!.verify!.ok)) {
      await enter(c, state.mvp ? 'done' : 'tools');
      break;
    }

    await step(c, log, 'implementer', async () => {
      const prompt = findings.length ? P.join(P.FIX, await handoff(c), P.findingsBlock('Findings of the reviewers', findings)) : P.join(P.FIX_VERIFY, await handoff(c));
      return consult<ImplementerOutput>(c, 'implementer', prompt, implementerSchema);
    });
    const verify = await step(c, log, 'verify', () => deps.verify());
    if (state.mvp) {
      if (verify.ok && !blocks().length) {
        await enter(c, 'done');
        break;
      }
      if (!verify.ok && r >= state.maxRounds) await dispute(c, [], false);
      state.round++;
      await deps.save(state);
      continue;
    }
    const judge = await step(c, log, 'judge', async () => {
      const prompt = P.join(
        P.JUDGE,
        planWithProject(state),
        P.findingsBlock('Findings of the reviewers', findings),
        P.responsesBlock(log.implementer!.responses),
        P.diffBlock(await deps.diff()),
        P.verifyBlock(verify),
      );
      // A fresh judge every round, with everything in the prompt, so it decides on the current code alone.
      return consult<Judgement>(c, 'judge', prompt, judgeSchema);
    });

    const blocking = judge.decisions
      .filter((d) => d.verdict === 'upheld' && d.blocking && !dismissed(c.state, d.id))
      .map((d) => ({ id: d.id, text: d.reason }));
    await nextRoundOrPhase(c, blocking, verify.ok, 'tools');
  }
}

async function tools(c: Ctx) {
  const { state, deps } = c;
  while (state.phase === 'tools') {
    const r = state.round;
    const log = roundLog(c, 'tools', r);
    if (r === 1) {
      const cr = await step(c, log, 'codeReview', async () => (await call(c, 'command', 'code-review', '/code-review')).text);
      const sr = await step(c, log, 'securityReview', async () => (await call(c, 'command', 'security-review', '/security-review')).text);
      await step(c, log, 'implementer', async () => {
        const prompt = P.join(P.FIX_TOOLS, await handoff(c), `## /code-review\n\n${cr}`, `## /security-review\n\n${sr}`);
        return consult<ImplementerOutput>(c, 'implementer', prompt, implementerSchema);
      });
    } else {
      await step(c, log, 'implementer', async () => consult<ImplementerOutput>(c, 'implementer', P.join(P.FIX_VERIFY, await handoff(c)), implementerSchema));
    }
    const verify = await step(c, log, 'verify', () => deps.verify());
    if (verify.ok) {
      await enter(c, 'done');
      break;
    }
    // One fix round only; a red verify after it goes to the owner.
    const a = await deps.ask('Verify is red after the fixes for /code-review and /security-review.', { r: 'one more round', s: 'stop' });
    state.owner.push({ phase: 'tools', round: r, id: 'verify', choice: a === 'r' ? 'round' : 'stop', note: '' });
    if (a !== 'r') throw new Stop('verify is red after /code-review and /security-review');
    state.round++;
    await deps.save(state);
  }
}

const item = (f: Finding) => ({ id: f.id, text: `${f.file}:${f.line} ${f.description}` });
