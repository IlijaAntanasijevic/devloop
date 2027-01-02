// Planning before the debate: a new branch plan, a plan compared with changed code, and a late answer.
// It runs on the same state, sessions, limits and questions as the debate, and the agents only read.
import * as P from '../debate/prompts.ts';
import { compareSchema, draftSchema, lateSchema, planSchema, questionsSchema, sharedSchema } from '../debate/schemas.ts';
import { consult, context, newSkills, newState, session, sessionKey, settle, statusLine } from '../debate/loop.ts';
import type { Ctx } from '../debate/loop.ts';
import { parsePlan } from '../debate/plan.ts';
import type { PlanConfig } from '../debate/plan.ts';
import type { SkillsConfig } from '../debate/skills.ts';
import { Pause, Stop } from '../debate/types.ts';
import type { AgentConfig, Deps, Question, State } from '../debate/types.ts';
import { answerLines, bodyOf, openLine, planFile } from './file.ts';
import { planPath, planWaits, sameAsNow } from './questions.ts';
import type { OpenQuestion } from './questions.ts';

export type RuleEdit = { file: string; old: string; new: string };
export type Rules = { rules: RuleEdit[]; records: { title: string; text: string }[] };
type Shared = Rules & { questions: Question[] };
type Draft = { branch: string; plan: string; open: string[]; questions: Question[] };
type Plan = { plan: string; questions: Question[] };
type Compared = Plan & { fits: boolean };
export type Late = Plan & { same: boolean; rules: RuleEdit[]; code: string[]; branch: string; content: string };

// The files and the project's own rules; tests pass fakes.
// `intro` is everything a new planner session needs besides its task.
export type PlannerDeps = Deps & { intro(state: State): string; open(): OpenQuestion[] };
export type PlanDeps = PlannerDeps & {
  sections: PlanConfig;
  // The commit the plan is written on.
  commit(): Promise<string>;
  writePlan(branch: string, text: string): void;
  // Why the edits cannot be made, or null.
  checkRules(r: Rules): string | null;
  writeRules(r: Rules): void;
  // The project's form of branch names, and why a new branch cannot have a name, or null.
  branchForm: string;
  checkBranch(name: string): string | null;
  // The current branch when a plan can still be written for it, otherwise empty.
  here: string;
};

export type PlanTask = { branch: string; task: string; roadmap: string; shared: boolean };

export function planState(t: PlanTask, o: { project: string; agent: AgentConfig; budgetStepUsd: number }): State {
  const { agent } = o;
  // Every agent of the planning runs on the planning model.
  const agents = { implementer: agent, critic: agent, planner: agent, 'docs-critic': agent, researcher: agent, 'reviewer-security': agent, 'reviewer-arch': agent, judge: agent, command: agent };
  return {
    ...newState('', t.branch, { ...o, profile: `${agent.model}, ${agent.effort}`, agents }),
    phase: 'planning',
    planning: { job: 'new', task: t.task, roadmap: t.roadmap, shared: t.shared, done: [], open: [], kept: [], from: 0 },
  };
}

// A new job on the branch's planning state: new sessions, and only its own answers go into the plan.
export function nextJob(state: State, job: 'compare' | 'late', kept: string[], body: string): State {
  const { planning: p } = state;
  return Object.assign(state, { phase: 'planning', round: state.round + 1, plan: body, stopReason: undefined, planning: { ...p!, job, done: [], open: [], kept, from: state.answers.length } });
}

export async function once(c: Ctx, name: string, run: () => Promise<void>) {
  const { state, deps } = c;
  const { done } = state.planning!;
  if (done.includes(name)) return;
  if (deps.paused?.()) throw new Pause('you paused it');
  deps.log(statusLine(state, name, deps.limits()));
  await run();
  done.push(name);
  await deps.save(state);
}

// `instructions` is the text the /devloop:plan skill reads too.
export const branchIntro = (instructions: string, { sections, paths }: PlanConfig, open: () => OpenQuestion[]) => (s: State) =>
  P.join(P.instructionsBlock(instructions), P.projectBlock(s.project), `## Sections of a plan\n\n${sections.join(', ')}; the paths are in ${paths}, one \`- path\` per line.`, s.plan ? P.planBlock(s.plan) : '', P.openBlock(open()));

const MAX_CORRECTIONS = 2;

// The planner's answer after the script has checked it; what cannot be used goes back with the reason.
export async function planner<T extends { questions: Question[] }>(c: Ctx, d: PlannerDeps, prompt: string, schema: object, check: (out: T) => string | null): Promise<T> {
  // Not `started`: a question the owner asked back can come before the first task.
  const s = session(c, sessionKey(c.state, 'planner'));
  const intro = s.intro ? '' : d.intro(c.state);
  s.intro = true;
  let out = await consult<T>(c, 'planner', P.join(prompt, intro), schema);
  for (let i = 0; ; i++) {
    const error = check(out);
    if (!error) return out;
    if (i === MAX_CORRECTIONS) {
      const a = await d.ask(`The planner's answer cannot be used: ${error}`, { r: 'let it try again', s: 'stop' });
      if (a === 's') throw new Stop(`the planner's answer cannot be used: ${error}`);
      i = 0;
    }
    out = await consult<T>(c, 'planner', P.invalid(error), schema);
  }
}

const planError = (d: PlanDeps) => (out: { plan: string }) => {
  try {
    parsePlan(bodyOf(out.plan), d.sections);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

// The owner reads it and accepts, or the planner changes it until they do.
export async function accept<T extends { questions: Question[] }>(c: Ctx, d: PlannerDeps, title: string, out: T, schema: object, check: (out: T) => string | null, show: (out: T) => string | Promise<string>): Promise<{ out: T; text: string }> {
  for (;;) {
    const text = await show(out);
    const a = await d.confirm(title, text);
    if (a === true) return { out, text };
    if (a === null) throw new Stop(`you stopped at: ${title}`);
    out = await planner<T>(c, d, P.change(a), schema, check);
  }
}

const rulesText = (r: Partial<Rules>) =>
  [
    ...(r.rules ?? []).map((e) => `## ${e.file}\n\n${e.old ? `Instead of:\n${e.old}\n\nnow:\n${e.new}` : `Added:\n${e.new}`}`),
    ...(r.records ?? []).map((x) => `## New decision record: ${x.title}\n\n${x.text}`),
  ].join('\n\n');

// Decisions of the plan: the lines it already had, the answers of this job, and every postponed one.
function decisions(c: Ctx, d: PlanDeps): string[] {
  const { answers, planning } = c.state;
  const { from, kept } = planning!;
  const open = d.open();
  const missing = (id?: string) => open.some((e) => e.id === id) && !kept.some((k) => k.startsWith(`- ${id} `));
  return [...kept, ...answerLines(answers.filter((a, i) => i >= from || missing(a.postponed)), open)];
}

const render = async (c: Ctx, d: PlanDeps, extra: string[] = []) =>
  planFile(c.state.branch, await d.commit(), c.state.plan, [...decisions(c, d), ...extra]);

const finish = async (c: Ctx) => {
  c.state.phase = 'done';
  await c.deps.save(c.state);
};

// Runs from wherever the saved state stopped. The plan is written at the end, or as unfinished when a blocking question has no answer.
export async function planBranch(state: State, d: PlanDeps, skills: SkillsConfig): Promise<void> {
  const c = context(state, [], d, skills);
  const p = state.planning!;
  const setPlan = (text: string) => {
    state.plan = bodyOf(text);
    c.planPaths = parsePlan(state.plan, d.sections).paths;
  };
  if (state.plan) setPlan(state.plan);
  try {
    if (p.shared) {
      await once(c, 'shared', async () => {
        const check = d.checkRules;
        let out = await planner<Shared>(c, d, P.join(P.SHARED, P.roadmapBlock(p.roadmap)), sharedSchema, check);
        if (out.rules.length || out.records.length) {
          ({ out } = await accept(c, d, 'Shared decisions of this phase', out, sharedSchema, check, rulesText));
          d.writeRules(out);
        }
        // They are in the rules now, so the plan does not repeat them.
        p.from = state.answers.length;
        state.noted = state.answers.length;
      });
    }
    await once(c, 'draft', async () => {
      const name = state.branch || `propose a name that matches ${d.branchForm || 'the names of the other branches'}`;
      const out = await planner<Draft>(c, d, P.join(P.DRAFT, P.taskBlock(p.task), `Branch: ${name}`, P.roadmapBlock(p.roadmap)), draftSchema, planError(d));
      while (!state.branch) {
        const a = await d.answer('devloop', { question: 'What is the name of the branch?', options: [{ label: out.branch, description: 'proposed by the planner' }, ...(d.here ? [{ label: d.here, description: 'the branch you are on' }] : [])] }, 1, 1);
        if (a === null || typeof a !== 'string') throw new Stop('the owner stopped at the name of the branch');
        const branch = a.split(': ')[0].trim();
        const problem = d.checkBranch(branch);
        if (problem) d.log(`"${branch}": ${problem}`);
        else state.branch = branch;
      }
      setPlan(out.plan);
      p.open = out.open;
      const near = d.open().filter((e) => e.files?.some((f) => c.planPaths.some((x) => f.startsWith(x))) && e.branch !== state.branch);
      if (near.length) d.log(`Open questions on the same paths: ${near.map((e) => `${e.id} ${e.question}`).join('; ')}`);
    });
    const look = async (agent: 'implementer' | 'critic', task: string) =>
      P.join(task, P.projectBlock(state.project), P.planBlock(await render(c, d)), await newSkills(c, agent, []), P.notedBlock(agent === 'implementer' ? p.open : []), P.openBlock(d.open()));
    await once(c, 'implementer', async () => void (await consult(c, 'implementer', await look('implementer', P.PLAN_QUESTIONS), questionsSchema)));
    await once(c, 'critic', async () => void (await consult(c, 'critic', await look('critic', P.PLAN_ATTACK), questionsSchema)));
    await once(c, 'plan', async () => {
      if (state.answers.length > p.from) setPlan((await planner<Plan>(c, d, P.FINAL, planSchema, planError(d))).plan);
    });
    await once(c, 'accept', async () => {
      const show = async (x: Plan) => (setPlan(x.plan), await d.save(state), render(c, d));
      d.writePlan(state.branch, (await accept(c, d, `Plan of ${state.branch}`, { plan: state.plan, questions: [] }, planSchema, planError(d), show)).text);
    });
    await finish(c);
  } catch (e) {
    // The unfinished plan goes to git too, with the questions it waits for.
    const waiting = d.open().filter((x) => x.branch === state.branch && planWaits(x));
    if (e instanceof Pause && state.branch && state.plan && waiting.length) d.writePlan(state.branch, await render(c, d, waiting.map(openLine)));
    throw e;
  }
}

// Before the debate of an older plan. `changed` is null when the plan's commit is not in this repo. Returns the text of the plan file.
export async function comparePlan(state: State, changed: string[] | null, d: PlanDeps, skills: SkillsConfig): Promise<string> {
  const c = context(state, [], d, skills);
  const before = state.plan;
  const out = await planner<Compared>(c, d, P.join(P.COMPARE, P.changedBlock(changed)), compareSchema, planError(d));
  state.plan = bodyOf(out.plan);
  const same = out.fits && state.plan === before && state.answers.length === state.planning!.from;
  const show = (x: Compared) => ((state.plan = bodyOf(x.plan)), render(c, d));
  // Only the commit is new, so there is nothing to read.
  const text = same ? await render(c, d) : (await accept(c, d, `Plan of ${state.branch} after the changes in the code`, out, compareSchema, planError(d), show)).text;
  d.writePlan(state.branch, text);
  await finish(c);
  return text;
}

// The owner's answer to one open question; ask-backs go to the planner.
export async function lateAnswer(state: State, e: OpenQuestion, d: Deps, skills: SkillsConfig): Promise<string> {
  const c = context(state, [], d, skills);
  await settle(c, 'planner', sessionKey(state, 'planner'), [{ q: { question: e.question, options: e.options }, n: 1, total: 1 }]);
  return state.answers.at(-1)!.answer;
}

// What the answer changes, accepted by the owner; null when it only confirms what already holds.
export async function applyLate(state: State, e: OpenQuestion, answer: string, stage: 'planned' | 'built' | 'merged', d: PlanDeps, skills: SkillsConfig): Promise<Late | null> {
  if (sameAsNow(e, answer)) return null;
  const c = context(state, [], d, skills);
  const check = (out: Late) =>
    out.same ? null
      : (state.plan && planError(d)(out)) || d.checkRules({ rules: out.rules, records: [] }) || (stage === 'merged' ? d.checkBranch(out.branch) : null);
  const before = state.plan;
  const first = await planner<Late>(c, d, P.late(e, answer, stage), lateSchema, check);
  if (first.same) return null;
  const lines = (text: string) => bodyOf(text).split('\n').filter((l) => l.trim());
  const show = (x: Late) => {
    const [old, now] = [lines(before), lines(x.plan)];
    return [
      `${e.id} ${e.question}`,
      `Until now: ${e.now}\nYour answer: ${answer}`,
      ...(stage === 'merged' || !before ? [] : [`## ${planPath(e.branch)}\n\n${[...old.filter((l) => !now.includes(l)).map((l) => `removed: ${l}`), ...now.filter((l) => !old.includes(l)).map((l) => `added: ${l}`)].join('\n') || 'Only the line of this question in Decisions.'}`]),
      rulesText(x),
      `## Code\n\n${x.code.map((l) => `- ${l}`).join('\n') || 'Nothing.'}`,
      stage === 'merged' ? `The branch is already merged, so this goes into the roadmap as a new branch:\n\n\`${x.branch}\`: ${x.content}` : stage === 'built' ? 'After you accept, a short debate changes the code.' : 'The branch is not built yet, so only the plan changes.',
    ].filter(Boolean).join('\n\n');
  };
  const { out } = await accept(c, d, `What the answer to ${e.id} changes`, first, lateSchema, check, show);
  return out.same ? null : { ...out, plan: bodyOf(out.plan) };
}
