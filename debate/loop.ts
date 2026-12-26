import * as P from './prompts.ts';
import { commitSchema, implementerSchema, judgeSchema, questionsSchema, reviewSchema } from './schemas.ts';
import { checkSubject } from '../checks/commits.mjs';
import { DEFAULTS } from '../checks/config.mjs';
import { skillNames } from './skills.ts';
import type { SkillsConfig } from './skills.ts';
import { AgentError, PHASE, Stop } from './types.ts';
import type {
  AgentName, Answer, CommitOutput, Deps, Finding, ImplementerOutput, Judgement, Phase, Question, Review, RoundLog, State,
} from './types.ts';

type Start = { project?: string; maxRounds?: number; budgetStepUsd?: number };

export function newState(plan: string, branch: string, o: Start = {}): State {
  const { maxRounds = DEFAULTS.debate.maxRounds, budgetStepUsd = DEFAULTS.debate.budgetStepUsd, project = '' } = o;
  return { plan, project, maxRounds, budgetStepUsd, branch, phase: 'implementation', round: 1, sessions: {}, rounds: [], owner: [], answers: [], nextBudgetAskUsd: budgetStepUsd };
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
export function statusLine(s: State, key: string): string {
  const { done, remaining, percent } = progress(s);
  const round = s.phase === 'tools' ? `round ${s.round}` : s.round <= s.maxRounds ? `round ${s.round} of at most ${s.maxRounds}` : `round ${s.round}, extra`;
  return `[${percent}%] ${PHASE[s.phase]}, ${round}: ${key} · step ${done + 1}, at least ${remaining - 1} left · $${totalCost(s).toFixed(2)}`;
}

type Ctx = { state: State; planPaths: string[]; deps: Deps; skills: SkillsConfig; budgetLock: Promise<void> };

// Runs from wherever the saved state stopped; every finished step is saved, so a crash repeats at most one step.
export async function runDebate(state: State, planPaths: string[], deps: Deps, skills: SkillsConfig = DEFAULTS.skills): Promise<State> {
  const c: Ctx = { state, planPaths, deps, skills, budgetLock: Promise.resolve() };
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
    c.deps.log(statusLine(c.state, key));
    (log as Record<string, unknown>)[key] = await run();
    log.costAfterUsd = totalCost(c.state);
    await c.deps.save(c.state);
  }
  return log[key] as T;
}

// Skills not yet sent in this session; implementer and critic add them by path as the diff grows.
async function newSkills(c: Ctx, agent: AgentName, key: string): Promise<string> {
  const paths = [...c.planPaths, ...(await c.deps.changedPaths())];
  const s = session(c, key);
  const names = skillNames(c.skills, agent, paths).filter((n) => !s.skills.includes(n));
  s.skills.push(...names);
  return names.length ? c.deps.skillText(names) : '';
}

function session(c: Ctx, key: string) {
  return (c.state.sessions[key] ??= { id: c.deps.newId(), started: false, costUsd: 0, skills: [] });
}

async function call<T>(c: Ctx, agent: AgentName | 'command', key: string, prompt: string, schema?: object): Promise<{ output: T; text: string }> {
  const s = session(c, key);
  // Owner answers this session has not seen yet go to every agent; a slash command takes no extra text.
  const seen = c.state.answers.length;
  if (agent !== 'command') prompt = P.join(prompt, P.ownerBlock(c.state.answers.slice(s.answers ?? 0)));
  for (;;) {
    // Asked before the call, so a stop never throws away an answer already paid for.
    // Serialized: the two parallel reviewers must not ask twice (or call after a stop).
    const turn = c.budgetLock.then(() => budget(c));
    c.budgetLock = turn.catch(() => undefined);
    await turn;
    try {
      const reply = await c.deps.callAgent({ agent, prompt, sessionId: s.id, resume: s.started, schema });
      s.started = true;
      s.costUsd = reply.costUsd;
      if (agent !== 'command') s.answers = seen;
      return { output: reply.output as T, text: reply.text };
    } catch (e) {
      if (!(e instanceof AgentError)) throw e;
      s.started ||= e.sessionStarted;
      s.costUsd = Math.max(s.costUsd, e.costUsd);
      await c.deps.save(c.state);
      // No JSON is a failed call, never an empty list of findings.
      const a = await c.deps.ask(`${agent} did not return a valid answer: ${e.message}`, { r: 'retry the call', s: 'stop' });
      if (a === 's') throw new Stop(`${agent} did not return an answer`);
    }
  }
}

// The agent stops at an open choice: nothing else runs until the owner answers, and the answers go back to the same session.
async function consult<T extends { questions: Question[] }>(c: Ctx, agent: AgentName, key: string, prompt: string, schema: object): Promise<T> {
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

// After a done debate the implementer, who saw every change, proposes the commit subject; checked like the commit-msg hook.
// One retry with the error; a second bad subject goes to the owner as it is.
export async function commitMessage(state: State, deps: Deps, git = DEFAULTS.git): Promise<{ message: string; error: string | null }> {
  const c: Ctx = { state, planPaths: [], deps, skills: DEFAULTS.skills, budgetLock: Promise.resolve() };
  const task = P.commit(git.commitTypes, state.branch);
  let prompt = task;
  for (let attempt = 1; ; attempt++) {
    const { message } = await consult<CommitOutput>(c, 'implementer', 'implementer', prompt, commitSchema);
    const error = checkSubject(message, git);
    if (!error || attempt === 2) {
      await deps.save(state);
      return { message, error };
    }
    prompt = P.join(task, `## Message check\n\n"${message}": ${error}`);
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
      const skills = P.skillsBlock(await newSkills(c, 'implementer', 'implementer'));
      if (prev) {
        const prompt = P.join(P.FIX, skills, P.findingsBlock('Findings of the critic', prev.critic!.findings.filter((f) => !dismissed(c.state, f.id))), P.verifyBlock(prev.verify!));
        return consult<ImplementerOutput>(c, 'implementer', 'implementer', prompt, implementerSchema);
      }
      // Questions before the first line of code.
      await consult(c, 'implementer', 'implementer', P.join(P.PREFLIGHT, planWithProject(state), skills), questionsSchema);
      return consult<ImplementerOutput>(c, 'implementer', 'implementer', P.IMPLEMENT, implementerSchema);
    });
    const verify = await step(c, log, 'verify', () => deps.verify());
    const critic = await step(c, log, 'critic', async () => {
      const skills = P.skillsBlock(await newSkills(c, 'critic', 'critic'));
      const diff = P.diffBlock(await deps.diff());
      const prompt = prev
        ? P.join(P.CRITIC_NEXT, skills, P.responsesBlock(log.implementer!.responses), diff, P.verifyBlock(verify))
        : P.join(P.CRITIC_FIRST, planWithProject(state), skills, diff, P.verifyBlock(verify));
      return consult<Review>(c, 'critic', 'critic', prompt, reviewSchema);
    });

    const blocking = critic.findings.filter((f) => f.blocking && !dismissed(c.state, f.id)).map(item);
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
      const lastVerify = P.verifyBlock([...state.rounds].reverse().find((x) => x.verify)!.verify!);
      const reviewer = async (agent: AgentName, key: 'security' | 'arch') =>
        step(c, log, key, async () => {
          const skills = P.skillsBlock(await newSkills(c, agent, key));
          const own = prev?.[key]?.findings ?? [];
          const prompt = prev
            ? P.join(P.REVIEW_NEXT, skills, P.findingsBlock('Your findings from the previous round', own), P.responsesBlock(prev.implementer?.responses ?? []), P.decisionsBlock(prev.judge?.decisions ?? []), diff, lastVerify)
            : P.join(P.REVIEW_FIRST, planWithProject(state), skills, diff, lastVerify);
          return consult<Review>(c, agent, key, prompt, reviewSchema);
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
      const prompt = P.join(P.FIX, P.findingsBlock('Findings of the reviewers', findings));
      return consult<ImplementerOutput>(c, 'implementer', 'implementer', prompt, implementerSchema);
    });
    const verify = await step(c, log, 'verify', () => deps.verify());
    const judge = await step(c, log, 'judge', async () => {
      const prompt = P.join(
        P.JUDGE,
        r === 1 ? planWithProject(state) : '',
        P.findingsBlock('Findings of the reviewers', findings),
        P.responsesBlock(log.implementer!.responses),
        P.diffBlock(await deps.diff()),
        P.verifyBlock(verify),
      );
      // A fresh judge every round, with everything in the prompt, so it decides on the current code alone.
      return consult<Judgement>(c, 'judge', `judge-${r}`, prompt, judgeSchema);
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
        const prompt = P.join(P.FIX_TOOLS, `## /code-review\n\n${cr}`, `## /security-review\n\n${sr}`);
        return consult<ImplementerOutput>(c, 'implementer', 'implementer', prompt, implementerSchema);
      });
    } else {
      const prev = roundLog(c, 'tools', r - 1);
      await step(c, log, 'implementer', () =>
        consult<ImplementerOutput>(c, 'implementer', 'implementer', P.join(P.FIX_VERIFY, P.verifyBlock(prev.verify!)), implementerSchema));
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
