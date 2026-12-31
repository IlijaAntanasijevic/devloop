// What the owner picks before a run. Pure, so the screen only draws it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFORT_LEVELS } from '../debate/args.ts';
import type { Effort } from '../debate/args.ts';
import { totalCost } from '../debate/loop.ts';
import { freshState } from '../debate/main.ts';
import type { Project } from '../debate/main.ts';
import { riskyTopics } from '../debate/profile.ts';
import { PHASE } from '../debate/types.ts';
import type { Profile, State } from '../debate/types.ts';

export type Plan = { path: string; text: string };
export type Flags = { profile?: string; effort?: Effort; securityEffort?: Effort };
export type Context = { project: Project; plans: Plan[]; flags: Flags };
export type Choice = { resume: boolean; plan: string; profile: string; agents: Profile; budgetStepUsd: number; keepAwake: boolean };

const AGENTS = ['implementer', 'critic', 'reviewer-security', 'reviewer-arch', 'judge', 'command'] as const;
type Agent = (typeof AGENTS)[number];
export type Field = 'debate' | 'plan' | 'profile' | `${Agent}.model` | `${Agent}.effort` | 'budget' | 'awake' | 'start';
export type Line = { label: string; fields: { field: Field; value: string; fixed?: boolean }[] };

const CHANGED = ', changed';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const profilesOf = (c: Context): Record<string, Profile> => c.project.cfg.debate.profiles;
const next = <T>(list: readonly T[], now: T, by: 1 | -1) => list[(list.indexOf(now) + by + list.length) % list.length] ?? list[0];

// A stopped debate cannot go on, so only a new one is offered.
export const resumable = (p: Project) => (p.saved && p.saved.phase !== 'stopped' ? p.saved : undefined);
export const savedText = (s: State) => `${PHASE[s.phase]}, round ${s.round}, $${totalCost(s).toFixed(2)}`;

// The last choice in this project, next to the debates and out of git. A plan belongs to its branch.
type Remembered = Omit<Choice, 'resume' | 'agents'> & { branch: string; agents?: Profile };
const memoryPath = (p: Project) => join(p.root, p.cfg.debate.dir, 'setup.json');

export function remember(c: Context, x: Choice) {
  const { resume: _, agents, ...rest } = x;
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
    keepAwake: last.keepAwake ?? cfg.debate.keepAwake,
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
    ...(saved ? [{ label: 'debate', fields: [{ field: 'debate' as const, value: x.resume ? `resume: ${savedText(saved)}` : 'new, replaces the saved one' }] }] : []),
    { label: 'plan', fields: [{ field: 'plan', value: x.resume ? 'the plan of the saved debate' : x.plan || 'none found', fixed: x.resume }] },
    { label: 'profile', fields: [{ field: 'profile', value: profileLabel(c, x) }] },
    ...AGENTS.map(agent),
    { label: 'ask about cost every', fields: [{ field: 'budget', value: `$${x.budgetStepUsd}` }] },
    { label: 'keep the computer awake', fields: [{ field: 'awake', value: x.keepAwake ? 'yes' : 'no' }] },
    { label: '', fields: [{ field: 'start', value: x.resume ? 'Resume the debate' : 'Start the debate' }] },
  ];
}

const BUDGET_STEP = 5;

export function change(c: Context, x: Choice, field: Field, by: 1 | -1): Choice {
  if (field === 'start' || lines(c, x).some((l) => l.fields.some((f) => f.field === field && f.fixed))) return x;
  if (field === 'debate') return { ...firstChoice(c, !x.resume), plan: x.plan, keepAwake: x.keepAwake };
  if (field === 'plan') return { ...x, plan: next(c.plans.map((p) => p.path), x.plan, by) ?? '' };
  if (field === 'profile') {
    const profile = next(Object.keys(profilesOf(c)), x.profile, by);
    return { ...x, profile, agents: structuredClone(profilesOf(c)[profile]) };
  }
  if (field === 'budget') return { ...x, budgetStepUsd: Math.max(BUDGET_STEP, x.budgetStepUsd + by * BUDGET_STEP) };
  if (field === 'awake') return { ...x, keepAwake: !x.keepAwake };
  const [agent, key] = field.split('.') as [Agent, 'model' | 'effort'];
  // The CLI's aliases, and what the project's own profiles use.
  const models = [...new Set(['haiku', 'sonnet', 'opus', 'fable', ...Object.values(profilesOf(c)).flatMap((p) => Object.values(p).map((a) => a.model)), x.agents[agent].model])];
  const value = next<string>(key === 'model' ? models : EFFORT_LEVELS, x.agents[agent][key], by);
  return { ...x, agents: { ...x.agents, [agent]: { ...x.agents[agent], [key]: value } } };
}

// Shown on the screen; the owner decides.
export function hints(c: Context, x: Choice): string[] {
  const plan = x.resume ? '' : (c.plans.find((p) => p.path === x.plan)?.text ?? '');
  const risky = riskyTopics(plan);
  return [
    ...(risky.length && x.profile !== 'max' ? [`The plan touches ${risky.join(', ')}. The max profile is suggested for that.`] : []),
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
    return { ...freshState(c.project, pluginRoot, text, path, x.profile), ...own, budgetStepUsd: x.budgetStepUsd, nextBudgetAskUsd: x.budgetStepUsd };
  }
  // The defaults fill what a state from an older devloop does not have.
  const state = { ...freshState(c.project, pluginRoot, saved.plan, saved.planPath ?? '', c.project.cfg.debate.profile), ...saved };
  if (!same(saved.agents, x.agents)) Object.assign(state, own, { switched: undefined });
  if (saved.budgetStepUsd !== x.budgetStepUsd) {
    state.budgetStepUsd = x.budgetStepUsd;
    state.nextBudgetAskUsd = x.budgetStepUsd * (Math.floor(totalCost(saved) / x.budgetStepUsd) + 1);
  }
  return state;
}
