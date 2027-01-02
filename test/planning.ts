// Planning on real repos for the tests of plan/: only the agents and the owner are scripted. Import it before anything that starts an agent.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, vi } from 'vitest';
import { openProject } from '../debate/project.ts';
import type { Project, Ui } from '../debate/project.ts';
import type { AgentCall, Question, Reply } from '../debate/types.ts';
import { newPlan } from '../plan/run.ts';
import type { PlanJob } from '../plan/run.ts';
import { commit, git, tempRepo, write } from './gitrepo.ts';
import { impl, judgement, review } from './harness.ts';

type Answer = object | ((req: AgentCall, n: number) => object);
const agents = vi.hoisted(() => ({ script: {} as Record<string, unknown>, calls: [] as { key: string; req: AgentCall }[] }));

export { agents };

// Keyed by the agent and the task in the first line of its prompt.
vi.mock('../debate/claude.ts', () => ({
  callClaude: () => async (req: AgentCall) => {
    const task = /^# (?:Task: |Task\n\n)?(.*)/.exec(req.prompt)?.[1] ?? '';
    const key = agents.script[`${req.agent}: ${task}`] !== undefined ? `${req.agent}: ${task}` : req.agent;
    agents.calls.push({ key: `${req.agent}: ${task}`, req });
    const a = agents.script[key] as Answer | undefined;
    if (a === undefined) throw new Error(`unscripted call of ${req.agent}: ${task}`);
    const output = typeof a === 'function' ? a(req, agents.calls.filter((c) => c.key === `${req.agent}: ${task}`).length - 1) : a;
    return { output, text: 'text', costUsd: 0 };
  },
}));

export const BODY = '## Rules\n\n- r\n\n## Acceptance criteria\n\n- a\n\n## Paths\n\n- src/export';
export const plan = (rule = 'r', questions: Question[] = []) => ({ plan: BODY.replace('- r', `- ${rule}`), questions });
export const none = { questions: [] };
export const BEFORE = 'questions before the debate';
// What every agent says unless a test wants something else.
const CLEAN: Record<string, Answer> = {
  'planner: shared decisions': { rules: [], records: [], ...none },
  'planner: draft': { branch: 'feat/from-planner', open: ['the format'], ...plan() },
  'planner: final plan': plan('final'),
  [`implementer: ${BEFORE}`]: none,
  [`critic: ${BEFORE}`]: none,
  'implementer: Owner answers': none,
  'critic: Owner answers': none,
  implementer: (req) => (JSON.stringify(req.schema).includes('"message"') ? { message: 'feat(export): add the export', ...none } : impl()),
  critic: review(),
  'reviewer-security': review(),
  'reviewer-arch': review(),
  judge: judgement(),
  command: {},
  'note-taker': { notes: [], cleanup: [] },
};

type Owner = { asks?: string[]; replies?: Reply[]; confirms?: (true | string | null)[] };
export function owner({ asks = [], replies = [], confirms = [] }: Owner = {}) {
  const seen = { asks: [] as string[], questions: [] as string[], texts: [] as string[], logs: [] as string[] };
  const ui: Ui = {
    async ask(question) {
      seen.asks.push(question);
      if (!asks.length) throw new Error(`unscripted ask: ${question}`);
      return asks.shift()!;
    },
    async answer(_agent, q) {
      seen.questions.push(q.question);
      if (!replies.length) throw new Error(`unscripted answer: ${q.question}`);
      return replies.shift()!;
    },
    async confirm(title, text) {
      seen.texts.push(`${title}\n${text}`);
      return confirms.length ? (confirms.shift() as true | string | null) : true;
    },
    log: (line) => void seen.logs.push(line),
    waitUntil: async () => {},
    listen: () => ({ tool: () => {} }),
  };
  return { ui, seen };
}

const ROADMAP = '# Roadmap\n\n## Phase 1: invoices\n\n| Branch | What |\n|---|---|\n| `feat/invoice-list` | List |\n| `feat/invoice-export` | Export |\n';
export const CONFIG = { verify: 'true', language: { documents: 'English', questions: 'English' } };
export const o = { pluginRoot: fileURLToPath(new URL('..', import.meta.url)), keepAwake: false, showCost: false };
export const agent = { model: 'opus', effort: 'high' };

export function repo(config: object = CONFIG) {
  const dir = tempRepo('plan-');
  write(dir, '.claude/devloop.json', JSON.stringify(config));
  write(dir, '.gitignore', '.debate/\n');
  write(dir, 'ROADMAP.md', ROADMAP);
  commit(dir, 'chore(repo): base');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main');
  return dir;
}
export async function project(dir: string): Promise<Project> {
  const spy = vi.spyOn(process, 'cwd').mockReturnValue(dir);
  try {
    return await openProject();
  } finally {
    spy.mockRestore();
  }
}
export const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');
export const branch = (dir: string) => git(dir, 'branch', '--show-current').stdout.trim();
export const job = (p: Project, ...branches: string[]): PlanJob => ({ phase: p.roadmap.find((x) => x.branches.includes(branches[0])), branches, agent });
export const keys = () => agents.calls.map((c) => c.key);
export const PLAN = 'docs/plans/feat/invoice-list.md';

// Plans `feat/invoice-list` and moves to its branch.
export async function planned(dir: string, asksFirst: Question[] = [], who: Owner = {}) {
  agents.script[`implementer: ${BEFORE}`] = { questions: asksFirst };
  const { ui, seen } = owner({ asks: ['y'], ...who });
  const p = await project(dir);
  const result = await newPlan(p, job(p, 'feat/invoice-list'), o, ui);
  agents.script[`implementer: ${BEFORE}`] = none;
  return { result, seen, p: await project(dir) };
}

beforeEach(() => {
  agents.script = { ...CLEAN };
  agents.calls = [];
});

