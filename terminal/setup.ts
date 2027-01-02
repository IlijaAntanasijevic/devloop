// What the owner picks before a run. Pure, so the screen only draws it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFORT_LEVELS } from '../debate/args.ts';
import type { Effort } from '../debate/args.ts';
import { totalCost } from '../debate/loop.ts';
import { freshState, isShortByDefault } from '../debate/project.ts';
import type { Project } from '../debate/project.ts';
import { riskyTopics } from '../debate/profile.ts';
import { PHASE } from '../debate/types.ts';
import type { AgentConfig, Profile, State, Way } from '../debate/types.ts';
import { hasPlan, heldBy, planBranchOf } from '../plan/run.ts';
import type { PlanJob } from '../plan/run.ts';
import type { ProjectChoice } from '../plan/project.ts';
import { concerns, planWaits } from '../plan/questions.ts';

export type Plan = { path: string; text: string };
export type Flags = { profile?: string; effort?: Effort; securityEffort?: Effort };
export type Context = { project: Project; plans: Plan[]; flags: Flags };
export type Choice = { resume: boolean; plan: string; profile: string; agents: Profile; budgetStepUsd: number; showCost: boolean; keepAwake: boolean; away: Way | ''; mvp: boolean };

const AGENTS = ['implementer', 'critic', 'reviewer-security', 'reviewer-arch', 'judge', 'command'] as const;
type Agent = (typeof AGENTS)[number];
// The ones a short debate does not call.
const FULL_ONLY: Agent[] = ['reviewer-arch', 'judge', 'command'];
export type Field = 'debate' | 'plan' | 'mvp' | 'profile' | `${Agent}.model` | `${Agent}.effort` | 'cost' | 'budget' | 'awake' | 'away' | 'start';
export type Line<F extends string = Field> = { label: string; fields: { field: F; value: string; fixed?: boolean }[] };

const AWAY: (Way | '')[] = ['', 'recommendation', 'leave-out'];
export const WAY_TEXT: Record<Way | '', string> = { '': 'wait for me', recommendation: 'go on by the recommendation', 'leave-out': 'leave that part out' };

const CHANGED = ', changed';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const profilesOf = (c: Context): Record<string, Profile> => c.project.cfg.debate.profiles;
const next = <T>(list: readonly T[], now: T, by: 1 | -1) => list[(list.indexOf(now) + by + list.length) % list.length] ?? list[0];

// A stopped debate cannot go on, so only a new one is offered.
export const resumable = (p: Project) => (p.saved && p.saved.phase !== 'stopped' ? p.saved : undefined);
export const savedText = (s: State, showCost: boolean) => `${PHASE[s.phase]}, round ${s.round}${showCost ? `, $${totalCost(s).toFixed(2)}` : ''}`;

// The last choice in this project, next to the debates and out of git. A plan belongs to its branch.
type Remembered = Omit<Choice, 'resume' | 'agents' | 'away' | 'mvp'> & { branch: string; agents?: Profile };
const memoryPath = (p: Project) => join(p.root, p.cfg.debate.dir, 'setup.json');

export function remember(c: Context, x: Choice) {
  // Being away and the length of the debate count for one run only.
  const { resume: _, away: __, mvp: ___, agents, ...rest } = x;
  // The table is kept only if the owner changed it, so a profile changed in the config still counts.
  const own: Remembered = { ...rest, branch: c.project.branch, ...(same(agents, profilesOf(c)[x.profile]) ? {} : { agents }) };
  mkdirSync(join(c.project.root, c.project.cfg.debate.dir), { recursive: true });
  writeFileSync(memoryPath(c.project), JSON.stringify(own, null, 2));
}

function remembered(c: Context): Partial<Remembered> {
  try {
    const r: Remembered = JSON.parse(readFileSync(memoryPath(c.project), 'utf8'));
    return Object.hasOwn(profilesOf(c), r.profile) ? r : {};
  } catch {
    // never chosen, or not readable: the config decides
    return {};
  }
}

// --profile wins over the last choice, which wins over the config.
export function firstChoice(c: Context, resume = resumable(c.project) !== undefined && c.project.saved!.phase !== 'done', plan?: string): Choice {
  const { cfg, branch, saved } = c.project;
  const last = remembered(c);
  const profile = c.flags.profile ?? last.profile ?? cfg.debate.profile;
  const known = (path?: string) => c.plans.find((p) => p.path === path)?.path;
  const choice: Choice = {
    resume,
    plan: plan ?? known(last.branch === branch ? last.plan : undefined) ?? c.plans.find((p) => p.path.endsWith(`${branch}.md`))?.path ?? c.plans[0]?.path ?? '',
    profile,
    agents: structuredClone((!c.flags.profile && last.agents) || profilesOf(c)[profile]),
    budgetStepUsd: last.budgetStepUsd ?? cfg.debate.budgetStepUsd,
    showCost: last.showCost ?? cfg.debate.showCost,
    keepAwake: last.keepAwake ?? cfg.debate.keepAwake,
    away: '',
    mvp: resume && saved ? !!saved.mvp : isShortByDefault(c.project),
  };
  if (!resume || !saved) return choice;
  const base = saved.profile.replace(CHANGED, '');
  return { ...choice, budgetStepUsd: saved.budgetStepUsd, ...(c.flags.profile ? {} : { profile: base, agents: structuredClone(saved.agents) }) };
}

export function profileLabel(c: Context, x: Choice): string {
  if (x.resume && same(c.project.saved!.agents, x.agents)) return c.project.saved!.profile;
  return same(profilesOf(c)[x.profile], x.agents) ? x.profile : x.profile + CHANGED;
}

// --effort and --security-effort win over the table, so those values cannot be changed here.
const fixedEffort = (c: Context, agent: Agent) => (agent === 'reviewer-security' ? c.flags.securityEffort : undefined) ?? c.flags.effort;

export function lines(c: Context, x: Choice): Line[] {
  const saved = resumable(c.project);
  const agent = (a: Agent): Line => ({
    label: a === 'command' ? '/code-review, /security-review' : a,
    fields: [
      { field: `${a}.model`, value: x.agents[a].model },
      { field: `${a}.effort`, value: fixedEffort(c, a) ?? x.agents[a].effort, fixed: fixedEffort(c, a) !== undefined },
    ],
  });
  return [
    ...(saved ? [{ label: 'debate', fields: [{ field: 'debate' as const, value: x.resume ? `resume: ${savedText(saved, x.showCost)}` : 'new, replaces the saved one' }] }] : []),
    { label: 'plan', fields: [{ field: 'plan', value: x.resume ? 'the plan of the saved debate' : x.plan || 'none found', fixed: x.resume }] },
    { label: 'MVP, a shorter debate', fields: [{ field: 'mvp', value: x.mvp ? 'yes' : 'no', fixed: x.resume }] },
    { label: 'profile', fields: [{ field: 'profile', value: profileLabel(c, x) }] },
    ...AGENTS.filter((a) => !x.mvp || !FULL_ONLY.includes(a)).map(agent),
    { label: 'show the cost at API prices', fields: [{ field: 'cost', value: x.showCost ? 'yes' : 'no' }] },
    ...(x.showCost ? [{ label: 'ask about cost every', fields: [{ field: 'budget' as const, value: `$${x.budgetStepUsd}` }] }] : []),
    { label: 'keep the computer awake', fields: [{ field: 'awake', value: x.keepAwake ? 'yes' : 'no' }] },
    { label: 'questions that can wait', fields: [{ field: 'away', value: WAY_TEXT[x.away] }] },
    { label: '', fields: [{ field: 'start', value: x.resume ? 'Resume the debate' : 'Start the debate' }] },
  ];
}

const BUDGET_STEP = 5;
// The CLI's aliases, and what the project's own profiles use.
const models = (c: Context, now: string) => [...new Set(['haiku', 'sonnet', 'opus', 'fable', ...Object.values(profilesOf(c)).flatMap((p) => Object.values(p).map((a) => a.model)), now])];

// Open questions of the plan's branch, or on the same paths.
function touching(c: Context, x: Choice) {
  const plan = c.plans.find((p) => p.path === x.plan);
  const branches = [c.project.branch, planBranchOf(x.resume ? (c.project.saved?.planPath ?? '') : x.plan)];
  const text = x.resume ? c.project.saved!.plan : (plan?.text ?? '');
  return c.project.open.filter((e) => branches.some((b) => concerns(e, b)) || e.files?.some((f) => text.includes(f)));
}

// A plan with a blocking question cannot start; a saved debate comes back to its question.
export const waitsFor = (c: Context, x: Choice) => (x.resume ? [] : touching(c, x).filter((e) => e.blocks && [c.project.branch, planBranchOf(x.plan)].some((b) => concerns(e, b)) && (planWaits(e) || !e.answer)));

export function change(c: Context, x: Choice, field: Field, by: 1 | -1): Choice {
  if (field === 'start' || lines(c, x).some((l) => l.fields.some((f) => f.field === field && f.fixed))) return x;
  if (field === 'debate') return { ...firstChoice(c, !x.resume), plan: x.plan, showCost: x.showCost, keepAwake: x.keepAwake, away: x.away };
  if (field === 'plan') return { ...x, plan: next(c.plans.map((p) => p.path), x.plan, by) ?? '' };
  if (field === 'profile') {
    const profile = next(Object.keys(profilesOf(c)), x.profile, by);
    return { ...x, profile, agents: structuredClone(profilesOf(c)[profile]) };
  }
  if (field === 'budget') return { ...x, budgetStepUsd: Math.max(BUDGET_STEP, x.budgetStepUsd + by * BUDGET_STEP) };
  if (field === 'away') return { ...x, away: next(AWAY, x.away, by) };
  if (field === 'mvp') return { ...x, mvp: !x.mvp };
  if (field === 'cost') return { ...x, showCost: !x.showCost };
  if (field === 'awake') return { ...x, keepAwake: !x.keepAwake };
  const [agent, key] = field.split('.') as [Agent, 'model' | 'effort'];
  const value = next<string>(key === 'model' ? models(c, x.agents[agent].model) : EFFORT_LEVELS, x.agents[agent][key], by);
  return { ...x, agents: { ...x.agents, [agent]: { ...x.agents[agent], [key]: value } } };
}

// Shown on the screen; the owner decides.
export function hints(c: Context, x: Choice): string[] {
  const plan = x.resume ? '' : (c.plans.find((p) => p.path === x.plan)?.text ?? '');
  const risky = riskyTopics(plan);
  const waits = waitsFor(c, x);
  const others = touching(c, x).filter((e) => !waits.includes(e));
  return [
    ...(waits.length ? [`The debate cannot start before you answer ${waits.map((e) => `${e.id} (${e.question})`).join(', ')}.`] : []),
    ...(others.length ? [`Open questions on this branch or its files: ${others.map((e) => `${e.id} ${e.question} For now: ${e.now}`).join('; ')}`] : []),
    ...(risky.length && x.profile !== 'max' ? [`The plan touches ${risky.join(', ')}. The max profile is suggested for that.`] : []),
    ...(x.mvp ? ['The short debate leaves out the architecture reviewer, the judge, /code-review and /security-review. "Finish the review" runs them later.'] : []),
    ...(x.mvp && risky.length ? [`For ${risky.join(', ')} the full debate is suggested: set MVP to no.`] : []),
    ...(!x.resume && !x.plan ? [`No markdown file here has the sections ${c.project.cfg.plan.sections.join(', ')}. For a plan elsewhere: devloop debate <plan.md>`] : []),
    ...(c.flags.effort ? [`Effort ${c.flags.effort} for every agent comes from --effort.`] : []),
    ...(c.flags.securityEffort ? [`Effort ${c.flags.securityEffort} for reviewer-security and /security-review comes from --security-effort.`] : []),
  ];
}

// The state a run starts from: a new one, or the saved one with what the owner changed.
export function toState(c: Context, x: Choice, pluginRoot: string): State {
  const { saved } = c.project;
  const own = { profile: profileLabel(c, x), agents: x.agents };
  if (!x.resume || !saved) {
    const { path, text } = c.plans.find((p) => p.path === x.plan)!;
    return { ...freshState(c.project, pluginRoot, text, path, x.profile, x.mvp), ...own, budgetStepUsd: x.budgetStepUsd, nextBudgetAskUsd: x.budgetStepUsd };
  }
  // The defaults fill what a state from an older devloop does not have.
  const state = { ...freshState(c.project, pluginRoot, saved.plan, saved.planPath ?? '', c.project.cfg.debate.profile, !!saved.mvp), ...saved };
  if (!same(saved.agents, x.agents)) Object.assign(state, own, { switched: undefined });
  if (saved.budgetStepUsd !== x.budgetStepUsd) {
    state.budgetStepUsd = x.budgetStepUsd;
    state.nextBudgetAskUsd = x.budgetStepUsd * (Math.floor(totalCost(saved) / x.budgetStepUsd) + 1);
  }
  return state;
}

// New plan: what to plan, how many branches at once and with which model. `what` is a branch of the roadmap, or empty for the owner's own task.
export type PlanChoice = { what: string; all: boolean } & AgentConfig;
export type PlanField = 'what' | 'all' | 'model' | 'effort' | 'start';

const isFree = (c: Context, branch: string) => !hasPlan(c.project.root, branch) && !c.project.unfinished.some((x) => x.branch === branch);
// Branches of the roadmap without a plan, in its order.
const free = (c: Context) => c.project.roadmap.flatMap((p) => p.branches).filter((b) => isFree(c, b));
const phaseOf = (c: Context, branch: string) => c.project.roadmap.find((p) => p.branches.includes(branch));
const together = (c: Context, x: PlanChoice) => phaseOf(c, x.what)?.branches.filter((b) => isFree(c, b)) ?? [];

export const firstPlan = (c: Context): PlanChoice => ({ what: free(c)[0] ?? '', all: false, model: c.project.cfg.plan.model, effort: c.project.cfg.plan.effort });

export function planLines(c: Context, x: PlanChoice): Line<PlanField>[] {
  const n = together(c, x).length;
  return [
    { label: 'plan', fields: [{ field: 'what', value: x.what || 'a task you describe', fixed: !free(c).length }] },
    ...(n > 1 ? [{ label: 'how many', fields: [{ field: 'all' as const, value: x.all ? `all ${n} branches of the phase` : 'this branch' }] }] : []),
    { label: 'model and effort', fields: [{ field: 'model', value: x.model }, { field: 'effort', value: x.effort }] },
    { label: '', fields: [{ field: 'start', value: 'Start planning' }] },
  ];
}

export function changePlan(c: Context, x: PlanChoice, field: PlanField, by: 1 | -1): PlanChoice {
  if (field === 'what') return { ...x, what: next([...free(c), ''], x.what, by), all: false };
  if (field === 'all') return { ...x, all: !x.all };
  if (field === 'model') return { ...x, model: next(models(c, x.model), x.model, by) };
  if (field === 'effort') return { ...x, effort: next<string>(EFFORT_LEVELS, x.effort, by) };
  return x;
}

// Open questions of the documents without which the chosen branches cannot be planned.
export const planHeld = (c: Context, x: PlanChoice) => planJob(c, x).branches.flatMap((b) => heldBy(c.project.open, b));

export function planHints(c: Context, x: PlanChoice): string[] {
  const phase = phaseOf(c, x.what);
  const { open, roadmap, cfg } = c.project;
  const near = open.filter((e) => (x.what ? concerns(e, x.what) || phase?.branches.includes(e.branch) : true));
  const held = [...new Set(planHeld(c, x))];
  return [
    ...(held.length ? [`This cannot be planned before you answer ${held.map((e) => `${e.id} (${e.question})`).join(', ')}.`] : []),
    ...(phase ? [`${phase.name}: ${phase.branches.length} branches, ${phase.branches.filter((b) => isFree(c, b)).length} without a plan.`] : []),
    ...(phase && phase.branches.every((b) => isFree(c, b)) ? ['The first plan of this phase, so what all its branches share is asked first.'] : []),
    ...(roadmap.length ? [] : [`${cfg.docs.roadmap} names no branches: a phase is a "## " heading, a branch is its name in backticks at the start of a table row or list item.`]),
    ...(near.length ? [`Open questions: ${near.map((e) => `${e.id} ${e.question}`).join('; ')}`] : []),
  ];
}

export const planJob = (c: Context, x: PlanChoice): PlanJob => ({ phase: phaseOf(c, x.what), branches: x.what ? (x.all ? together(c, x) : [x.what]) : [], agent: { model: x.model, effort: x.effort } });

// New project: how small choices come up, whether similar products are looked up, and the planning model.
export type ProjectField = 'small' | 'similar' | 'model' | 'effort' | 'start';

export const firstProject = ({ project: { cfg } }: Context): ProjectChoice => ({ small: 'mark', similar: cfg.plan.similar, model: cfg.plan.model, effort: cfg.plan.effort });

export const projectLines = (x: ProjectChoice): Line<ProjectField>[] => [
  { label: 'small choices', fields: [{ field: 'small', value: x.small === 'mark' ? 'proposals I read in the text' : 'a question for each one' }] },
  { label: 'look up similar products', fields: [{ field: 'similar', value: x.similar ? 'yes, by words I confirm' : 'no' }] },
  { label: 'model and effort', fields: [{ field: 'model', value: x.model }, { field: 'effort', value: x.effort }] },
  { label: '', fields: [{ field: 'start', value: 'Start the project' }] },
];

export function changeProject(c: Context, x: ProjectChoice, field: ProjectField, by: 1 | -1): ProjectChoice {
  if (field === 'small') return { ...x, small: x.small === 'mark' ? 'ask' : 'mark' };
  if (field === 'similar') return { ...x, similar: !x.similar };
  if (field === 'model') return { ...x, model: next(models(c, x.model), x.model, by) };
  if (field === 'effort') return { ...x, effort: next<string>(EFFORT_LEVELS, x.effort, by) };
  return x;
}

export const projectHints = (x: ProjectChoice): string[] => [
  'You tell the idea, and devloop writes the logic of the product, the rules, the architecture, the design, the protections and the roadmap. You accept each document before the next one starts.',
  ...(x.small === 'ask' ? ['With a question for each small choice, a whole project can have more than 100 of them.'] : []),
  ...(x.similar ? ['A part of your idea then leaves this computer: the search words you confirm.'] : []),
];
