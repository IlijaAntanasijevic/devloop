import * as P from './prompts.ts';
import { commitSchema, implementerSchema, judgeSchema, questionsSchema, reviewSchema } from './schemas.ts';
import { checkSubject } from '../checks/commits.mjs';
import { DEFAULTS } from '../checks/config.mjs';
import { dateTime, limitsText } from './limits.ts';
import { skillNames } from './skills.ts';
import type { SkillsConfig } from './skills.ts';
import { AgentError, PHASE, Pause, Stop } from './types.ts';
import type {
  AgentName, Answer, CommitOutput, Deps, Finding, ImplementerOutput, Judgement, Limits, Phase, Profile, Question, Review, RoundLog, RunStats, State, Tokens,
} from './types.ts';

type Start = { project?: string; maxRounds?: number; budgetStepUsd?: number; profile?: string; agents?: Profile };

// No new agent call above this share of a usage limit.
const LIMIT_PERCENT = 90;
// The limit is not always open again in the second the CLI names.
const RESET_MARGIN_MS = 30_000;
const RETRY_MS = 15 * 60_000;
// A cheaper implementer with blocking findings after this many critic rounds is stuck.
const SWITCH_AFTER_ROUND = 2;

export function newState(plan: string, branch: string, o: Start = {}): State {
  const { maxRounds = DEFAULTS.debate.maxRounds, budgetStepUsd = DEFAULTS.debate.budgetStepUsd, project = '', profile = 'max', agents = DEFAULTS.debate.profiles.max } = o;
  return { plan, project, maxRounds, budgetStepUsd, profile, agents: structuredClone(agents), branch, phase: 'implementation', round: 1, sessions: {}, rounds: [], calls: [], owner: [], answers: [], nextBudgetAskUsd: budgetStepUsd };
}

export const totalCost = (s: State) => Object.values(s.sessions).reduce((sum, x) => sum + x.costUsd, 0);

// Steps of a round that ends clean; review with findings adds the author's fix, verify and the judge.
const IMPLEMENTATION_STEPS: (keyof RoundLog)[] = ['implementer', 'verify', 'critic'];
const REVIEW_STEPS: (keyof RoundLog)[] = ['security', 'arch'];
const REVIEW_FIX_STEPS: (keyof RoundLog)[] = ['security', 'arch', 'implementer', 'verify', 'judge'];
const TOOLS_STEPS: (keyof RoundLog)[] = ['codeReview', 'securityReview', 'implementer', 'verify'];
const TOOLS_NEXT_STEPS: (keyof RoundLog)[] = ['implementer', 'verify'];
const STEP_KEYS = [...new Set([...IMPLEMENTATION_STEPS, ...REVIEW_FIX_STEPS, ...TOOLS_STEPS])];

// Done steps against the fewest still ahead if every step from now ends clean.
export function progress(s: State): { done: number; remaining: number; percent: number } {
  const done = s.rounds.reduce((n, r) => n + STEP_KEYS.filter((k) => r[k] !== undefined).length, 0);
  const log = s.rounds.find((r) => r.phase === s.phase && r.round === s.round);
  const left = (steps: (keyof RoundLog)[]) => steps.filter((k) => log?.[k] === undefined).length;
  let remaining = 0;
  if (s.phase === 'implementation') remaining = left(IMPLEMENTATION_STEPS) + REVIEW_STEPS.length + TOOLS_STEPS.length;
  if (s.phase === 'review') {
    const findings = [...(log?.security?.findings ?? []), ...(log?.arch?.findings ?? [])].filter((f) => !dismissed(s, f.id));
    remaining = left(log?.security && log.arch && findings.length ? REVIEW_FIX_STEPS : REVIEW_STEPS) + TOOLS_STEPS.length;
  }
  if (s.phase === 'tools') remaining = left(s.round === 1 ? TOOLS_STEPS : TOOLS_NEXT_STEPS);
  return { done, remaining, percent: Math.floor((100 * done) / (done + remaining || 1)) };
}

// One line per step, and the answer to the owner's Enter while no question waits.
export function statusLine(s: State, key: string, limits: Limits = {}): string {
  const { done, remaining, percent } = progress(s);
  const round = s.phase === 'tools' ? `round ${s.round}` : s.round <= s.maxRounds ? `round ${s.round} of at most ${s.maxRounds}` : `round ${s.round}, extra`;
  return `[${percent}%] ${PHASE[s.phase]}, ${round}: ${key} · step ${done + 1}, at least ${remaining - 1} left · ${[`$${totalCost(s).toFixed(2)}`, limitsText(limits)].filter(Boolean).join(' · ')}`;
}

type Ctx = { state: State; planPaths: string[]; deps: Deps; skills: SkillsConfig; gateLock: Promise<void>; weeklyAsked?: boolean };

// Runs from wherever the saved state stopped; every finished step is saved, so a crash repeats at most one step.
export async function runDebate(state: State, planPaths: string[], deps: Deps, skills: SkillsConfig = DEFAULTS.skills): Promise<State> {
  const c: Ctx = { state, planPaths, deps, skills, gateLock: Promise.resolve() };
  // Cut off before its first answer: the CLI may already know the id and would refuse it.
  for (const [key, s] of Object.entries(state.sessions)) if (!s.started) delete state.sessions[key];
  try {
    if (state.phase === 'implementation') await implementation(c);
    if (state.phase === 'review') await review(c);
    if (state.phase === 'tools') await tools(c);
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

const dismissed = (s: State, id: string) => s.owner.some((o) => o.id === id && o.choice === 'dismiss');

// The first message of a session carries the project facts next to the plan.
const planWithProject = (s: State) => P.join(P.projectBlock(s.project), P.planBlock(s.plan));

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
const sessionKey = (s: State, agent: AgentName) => `${agent}-${s.phase}-${s.round}`;

// Skills not yet sent in this session; implementer and critic add them by path as the diff grows.
async function newSkills(c: Ctx, agent: AgentName, changed?: string[]): Promise<string> {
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
  const earlier = state.rounds.filter((r) => r.phase === state.phase && r.round < state.round);
  const open = (earlier.at(-1)?.[key]?.findings ?? []).filter((f) => !dismissed(state, f.id));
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

function session(c: Ctx, key: string) {
  return (c.state.sessions[key] ??= { id: c.deps.newId(), started: false, costUsd: 0, skills: [] });
}

async function call<T>(c: Ctx, agent: AgentName | 'command', key: string, prompt: string, schema?: object): Promise<{ output: T; text: string }> {
  const s = session(c, key);
  const { phase, round } = c.state;
  const name = agent === 'command' ? prompt : agent;
  const { model, effort } = c.state.agents[agent];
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
  // Owner answers this session has not seen yet go to every agent; a slash command takes no extra text.
  const seen = c.state.answers.length;
  if (agent !== 'command') prompt = P.join(prompt, P.ownerBlock(c.state.answers.slice(s.answers ?? 0)));
  for (;;) {
    // Asked before the call, so a stop never throws away an answer already paid for.
    // Serialized: the two parallel reviewers must not ask twice (or call after a stop).
    const turn = c.gateLock.then(() => limitGate(c)).then(() => budget(c));
    c.gateLock = turn.catch(() => undefined);
    await turn;
    try {
      const reply = await c.deps.callAgent({ agent, name, model, effort, prompt, sessionId: s.id, resume: s.started, schema });
      s.started = true;
      book(reply.costUsd, reply.run);
      if (agent !== 'command') s.answers = seen;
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
async function consult<T extends { questions: Question[] }>(c: Ctx, agent: AgentName, prompt: string, schema: object): Promise<T> {
  const key = sessionKey(c.state, agent);
  let out = (await call<T>(c, agent, key, prompt, schema)).output;
  while (out.questions.length) {
    const answers: Answer[] = [];
    for (const [i, q] of out.questions.entries()) {
      const a = await c.deps.answer(agent, q, i + 1, out.questions.length);
      if (a === null) throw new Stop(`the owner stopped at a question from ${agent}`);
      answers.push({ phase: c.state.phase, round: c.state.round, agent, question: q.question, answer: a });
    }
    c.state.answers.push(...answers);
    await c.deps.save(c.state);
    out = (await call<T>(c, agent, key, P.ANSWERED, schema)).output;
  }
  return out;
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
  const a = await c.deps.ask(`The estimated cost of this feature is $${total.toFixed(2)}. Continue?`, { y: 'yes, continue', n: 'no, stop' });
  c.state.owner.push({ phase: c.state.phase, round: c.state.round, id: 'budget', choice: a === 'y' ? 'continue' : 'stop', note: `$${total.toFixed(2)}` });
  if (a !== 'y') throw new Stop((c.state.stopReason = `budget: $${total.toFixed(2)}`));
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
  if (c.state.round >= c.state.maxRounds && !(await dispute(c, blocking, verifyOk))) return enter(c, next);
  c.state.round++;
  await c.deps.save(c.state);
}

// Stays for the rest of the debate: the state keeps the changed table.
function switchToOpus(c: Ctx) {
  const { state } = c;
  const { model } = state.agents.implementer;
  if (state.round < SWITCH_AFTER_ROUND || !/sonnet|haiku/i.test(model)) return;
  state.agents.implementer = { ...state.agents.implementer, model: 'opus' };
  state.switched = { round: state.round, from: model };
  c.deps.log(`Round ${state.round} still has blocking findings: the implementer switches from ${model} to opus until the end of this debate.`);
}

async function enter(c: Ctx, phase: Phase) {
  c.state.phase = phase;
  c.state.round = 1;
  await c.deps.save(c.state);
}

async function implementation(c: Ctx) {
  const { state, deps } = c;
  while (state.phase === 'implementation') {
    const r = state.round;
    const log = roundLog(c, 'implementation', r);
    const prev = r > 1 ? roundLog(c, 'implementation', r - 1) : undefined;

    await step(c, log, 'implementer', async () => {
      if (prev) {
        const prompt = P.join(P.FIX, await handoff(c), P.findingsBlock('Findings of the critic', prev.critic!.findings.filter((f) => !dismissed(c.state, f.id))));
        return consult<ImplementerOutput>(c, 'implementer', prompt, implementerSchema);
      }
      // Questions before the first line of code.
      await consult(c, 'implementer', P.join(P.PREFLIGHT, planWithProject(state), await newSkills(c, 'implementer')), questionsSchema);
      return consult<ImplementerOutput>(c, 'implementer', P.IMPLEMENT, implementerSchema);
    });
    const verify = await step(c, log, 'verify', () => deps.verify());
    const critic = await step(c, log, 'critic', async () => {
      const prompt = P.join(
        prev ? P.CRITIC_NEXT : P.CRITIC_FIRST,
        planWithProject(state),
        await newSkills(c, 'critic'),
        prev ? P.join(ownFindings(c, 'critic'), P.responsesBlock(log.implementer!.responses)) : '',
        P.diffBlock(await deps.diff()),
        P.verifyBlock(verify),
      );
      return consult<Review>(c, 'critic', prompt, reviewSchema);
    });

    const blocking = critic.findings.filter((f) => f.blocking && !dismissed(c.state, f.id)).map(item);
    if (blocking.length || !verify.ok) switchToOpus(c);
    await nextRoundOrPhase(c, blocking, verify.ok, 'review');
  }
}

async function review(c: Ctx) {
  const { state, deps } = c;
  while (state.phase === 'review') {
    const r = state.round;
    const log = roundLog(c, 'review', r);
    const prev = r > 1 ? roundLog(c, 'review', r - 1) : undefined;

    if (!log.security || !log.arch) {
      const diff = P.diffBlock(await deps.diff());
      // Reviewers get the green verify that let the review start, or the one from the previous review round.
      const lastVerify = P.verifyBlock(state.rounds.findLast((x) => x.verify)!.verify!);
      const reviewer = async (agent: AgentName, key: 'security' | 'arch') =>
        step(c, log, key, async () => {
          const prompt = P.join(
            prev ? P.REVIEW_NEXT : P.REVIEW_FIRST,
            planWithProject(state),
            await newSkills(c, agent),
            prev ? P.join(ownFindings(c, key), P.responsesBlock(prev.implementer?.responses ?? []), P.decisionsBlock(prev.judge?.decisions ?? [])) : '',
            diff,
            lastVerify,
          );
          return consult<Review>(c, agent, prompt, reviewSchema);
        });
      // Both reviewers are read-only, so they run side by side.
      await Promise.all([reviewer('reviewer-security', 'security'), reviewer('reviewer-arch', 'arch')]);
    }
    const findings = [...log.security!.findings, ...log.arch!.findings].filter((f) => !dismissed(c.state, f.id));
    if (findings.length === 0) {
      await enter(c, 'tools');
      break;
    }

    await step(c, log, 'implementer', async () => {
      const prompt = P.join(P.FIX, await handoff(c), P.findingsBlock('Findings of the reviewers', findings));
      return consult<ImplementerOutput>(c, 'implementer', prompt, implementerSchema);
    });
    const verify = await step(c, log, 'verify', () => deps.verify());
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
