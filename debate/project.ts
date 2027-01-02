// The project a command runs in, and what the agents need from it: git, the config, the saved states and the lists in docs/.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { mergeConfig } from '../init/init.mjs';
import { PROJECT_NOTES, listNotes, openMemory } from '../plan/memory.ts';
import { PROJECT, addQuestion, closeQuestion, nowText, openQuestions, planWaits } from '../plan/questions.ts';
import type { OpenQuestion } from '../plan/questions.ts';
import { goesOver, notNow, parseRoadmap } from '../plan/roadmap.ts';
import type { RoadmapPhase } from '../plan/roadmap.ts';
import type { Effort } from './args.ts';
import { keepAwake } from './awake.ts';
import { callClaude } from './claude.ts';
import { branchBase, changedPaths, workingDiff } from './diff.ts';
import type { Listener } from './events.ts';
import { limitsFromText, readLimits } from './limits.ts';
import { newState } from './loop.ts';
import { NEW_NOTES, notesBlock, projectText } from './prompts.ts';
import { guardSensitive, readSensitive, sensitiveDocuments } from './sensitive.ts';
import { skillText } from './skills.ts';
import { AgentError } from './types.ts';
import type { Deps, Limits, Profile, State, Way } from './types.ts';
import { runCheck } from './verify.ts';

const sh = promisify(execFile);
export const git = async (root: string, ...args: string[]) => (await sh('git', args, { cwd: root, maxBuffer: 64 << 20 })).stdout.trim();
export const works = (root: string, ...args: string[]) => git(root, ...args).then(() => true, () => false);

export const BUSINESS = 'docs/BUSINESS.md';
export const SECURITY = 'docs/SECURITY.md';
// Written in the last step of a project from zero.
export const START_FILES = ['CLAUDE.md', 'README.md'];
// The skills in the map that live in the project itself.
export const projectSkills = ({ root, cfg: { skills } }: Pick<Project, 'root' | 'cfg'>) =>
  [...new Set([...skills.byPath.flatMap((x: { skills: string[] }) => x.skills), ...Object.values<string[]>(skills.base).flat()])].filter((n) => !n.includes(':') && existsSync(join(root, '.claude/skills', n, 'SKILL.md')));
export const projectDir = () => git(process.cwd(), 'rev-parse', '--show-toplevel');
export const branchDir = (root: string, cfg: { debate: { dir: string } }, branch: string) => join(root, cfg.debate.dir, branch);

// /security-review compares with origin/HEAD. Without it the review looks at nothing, and the debate would still end as done.
export async function originHeadProblem(root: string, mainBranch: string): Promise<string | null> {
  if (await works(root, 'rev-parse', '--verify', '--quiet', 'origin/HEAD^{commit}')) return null;
  const fix = (await works(root, 'remote', 'get-url', 'origin')) ? 'git remote set-head origin --auto' : `git symbolic-ref refs/remotes/origin/HEAD refs/heads/${mainBranch}`;
  return `There is no origin/HEAD, so /security-review would have nothing to compare the changes with. Run this once, then start again:\n  ${fix}`;
}

// `problem` is why a debate cannot start here; `saved` is the state of the branch's last debate.
// `unfinished` are the branch plans that were interrupted or wait for an answer.
export type Project = {
  root: string;
  cfg: ReturnType<typeof loadConfig>;
  branch: string;
  dir: string;
  problem: string | null;
  saved?: State;
  open: OpenQuestion[];
  unfinished: { branch: string; detail: string }[];
  roadmap: RoadmapPhase[];
  // False in a folder that is not a git repo yet; there only a new project can start.
  git: boolean;
  // The documents of a project from zero: not begun, still being written, or there.
  documents: 'none' | 'started' | 'done';
  // A change of the idea that is not finished, and the steps after the documents whose files are not there.
  changing: boolean;
  missing: ('skills' | 'start')[];
};

export async function readState(path: string): Promise<State | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    // no saved state, or not readable: fresh start
    return undefined;
  }
}

// Written aside and renamed, so a crash never leaves half a state; synchronous, because both reviewers save.
export function writeState(path: string, s: State) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(s, null, 2));
  renameSync(`${path}.tmp`, path);
}

export const projectStatePath = (p: Pick<Project, 'root' | 'cfg'>) => join(p.root, p.cfg.debate.dir, 'project.json');
// The state of a change of the idea, or of one step on its own; a stop keeps it, and the next start goes on from it.
export const stepStatePath = (p: Pick<Project, 'root' | 'cfg'>, step: string) => join(p.root, p.cfg.debate.dir, `project-${step}.json`);
export const planStatePath = (p: Pick<Project, 'root' | 'cfg'>, branch: string) => join(branchDir(p.root, p.cfg, branch), 'plan.json');

async function unfinishedPlans(root: string, cfg: Project['cfg'], open: OpenQuestion[]): Promise<Project['unfinished']> {
  const states = await Promise.all(globSync('**/plan.json', { cwd: join(root, cfg.debate.dir) }).map((f) => readState(join(root, cfg.debate.dir, f))));
  const interrupted = states.flatMap((s) => (s?.phase === 'planning' && s.branch ? [s.branch] : []));
  const waiting = open.filter(planWaits);
  return [...new Set([...waiting.map((e) => e.branch), ...interrupted])].sort().map((branch) => {
    const [own, left] = [waiting.filter((e) => e.branch === branch), waiting.filter((e) => e.branch === branch && !e.answer)];
    return { branch, detail: left.length ? `waits for your answer: ${left.map((e) => e.id).join(', ')}` : own.length ? 'answered, goes on' : 'interrupted' };
  });
}

export function readRoadmap(root: string, cfg: Project['cfg']): string {
  try {
    return readFileSync(join(root, cfg.docs.roadmap), 'utf8');
  } catch {
    // no roadmap: the owner describes the task
    return '';
  }
}

// Read again where a run has just written it.
export const roadmapOf = ({ root, cfg }: Pick<Project, 'root' | 'cfg'>) => parseRoadmap(readRoadmap(root, cfg), (b) => new RegExp(cfg.git.branch).test(b));

export async function openProject(): Promise<Project> {
  if (!(await works(process.cwd(), 'rev-parse', '--show-toplevel'))) {
    const root = process.cwd();
    const cfg = loadConfig(root);
    return { root, cfg, branch: '', dir: branchDir(root, cfg, ''), problem: 'This folder is not a git repo yet. "New project" on the first screen of devloop makes one.', open: [], unfinished: [], roadmap: [], git: false, documents: 'none', changing: false, missing: [] };
  }
  const root = await projectDir();
  const cfg = loadConfig(root);
  const branch = await git(root, 'branch', '--show-current');
  const dir = branchDir(root, cfg, branch);
  let problem: string | null;
  if (!cfg.verify) problem = `${CONFIG_FILE} has no verify command; choose "Setup" on the first screen of devloop.`;
  else if (!branch || branch === cfg.mainBranch) problem = `The debate loop runs only on a feature branch, not on ${cfg.mainBranch}.`;
  else problem = await originHeadProblem(root, cfg.mainBranch);
  const saved = branch ? await readState(join(dir, 'state.json')) : undefined;
  const open = openQuestions(root);
  const documents = (await readState(projectStatePath({ root, cfg })))?.phase === 'planning' ? 'started' : existsSync(join(root, BUSINESS)) ? 'done' : 'none';
  const changing = (await readState(stepStatePath({ root, cfg }, 'idea')))?.phase === 'planning';
  const missing: Project['missing'] = documents !== 'done' ? [] : [...(globSync('.claude/skills/*/SKILL.md', { cwd: root }).length ? [] : ['skills' as const]), ...(START_FILES.every((f) => existsSync(join(root, f))) ? [] : ['start' as const])];
  return { root, cfg, branch, dir, problem, saved, open, changing, missing, unfinished: await unfinishedPlans(root, cfg, open), roadmap: roadmapOf({ root, cfg }), git: true, documents };
}

export const projectOf = (p: Pick<Project, 'root' | 'cfg'>, pluginRoot: string) => projectText(p.cfg, `node "${join(pluginRoot, 'bin/devloop.mjs')}"`, sensitiveDocuments(p.cfg), notNow(readRoadmap(p.root, p.cfg)).length > 0);

export function unknownProfile(cfg: Project['cfg'], name: string): string | null {
  const known = Object.keys(cfg.debate.profiles);
  return known.includes(name) ? null : `Unknown profile "${name}"; use one of: ${known.join(', ')}.`;
}

// A branch that goes over the code of short debates is never short itself.
export const isShortByDefault = (p: Pick<Project, 'root' | 'cfg' | 'branch'>): boolean => p.cfg.mvp && !goesOver(readRoadmap(p.root, p.cfg), p.branch).length;

export function freshState(p: Project, pluginRoot: string, planText: string, planPath: string, profile: string, mvp = isShortByDefault(p)): State {
  const { maxRounds, budgetStepUsd } = p.cfg.debate;
  const profiles: Record<string, Profile> = p.cfg.debate.profiles;
  return { ...newState(planText, p.branch, { project: projectOf(p, pluginRoot), mvp, maxRounds, budgetStepUsd, profile, agents: profiles[profile] }), planPath };
}

// The notes for a session that devloop starts without a run, like the pentest.
export const notesText = (root: string) => notesBlock(listNotes(root));

// What a run shows and asks; the plain terminal and the full-screen one both implement it.
export type Ui = Pick<Deps, 'ask' | 'answer' | 'confirm' | 'log' | 'waitUntil'> & {
  listen(name: string): Omit<Listener, 'limits'>;
  // Lets the terminal follow the calls, the checks and the saved state, and pause the run.
  watch?(deps: Deps, state: State): Deps;
};
// Planning a project from zero runs only on the full screen: long text of the owner (null goes back), and a list to choose from (null stops).
export type Choosable = { label: string; detail?: string; on: boolean };
export type FullUi = Ui & {
  write(title: string, hint: string): Promise<string | null>;
  pick(title: string, text: string, items: Choosable[], sum?: (chosen: number[]) => string): Promise<number[] | null>;
};
export type RunOptions = { pluginRoot: string; keepAwake: boolean; showCost: boolean; effort?: Effort; securityEffort?: Effort };
// `report`: a debate ran, so its report belongs under the text. `plan` is a plan ready for its debate, on its branch.
export type Outcome = { code: number; text: string; report?: boolean; plan?: string };

export const WAYS: Way[] = ['recommendation', 'leave-out'];

// Connects a state to the agents, the project's files and the owner, for the time of `work`.
export async function withDeps<T>(p: Project, state: State, o: RunOptions, ui: Ui, save: (s: State) => void, work: (deps: Deps) => Promise<T>): Promise<T> {
  const { root, cfg } = p;
  state.showCost = o.showCost;
  const calls = new AbortController();
  let limits: Limits = {};
  const callAgent = callClaude(root, { pluginDir: o.pluginRoot, effortAll: o.effort, securityEffort: o.securityEffort, signal: calls.signal }, (name) => ({
    ...ui.listen(name),
    limits: (info) => (limits = readLimits(info, limits)),
  }));
  const base = () => branchBase(root, cfg.mainBranch);
  const memory = openMemory(root);
  // Agents may not change the notes. The hook stops the usual ways, and this finds the rest before the next agent reads them.
  // One at a time, because two reviewers can end together.
  let looking: Promise<unknown> = Promise.resolve();
  const guardNotes = () => {
    const turn = looking.then(async () => {
      const changes = calls.signal.aborted ? null : memory.changes();
      if (!changes) return;
      const a = await ui.ask(`The notes in memory were changed, and not by devloop. An agent may not do that; or did you edit them yourself?\n\n${changes}`, { r: 'put the old notes back', k: 'keep the change, it is mine' });
      if (a === 'k') memory.keep();
      else memory.restore();
    });
    looking = turn.catch(() => undefined);
    return turn;
  };
  const deps: Deps = {
    async callAgent(req) {
      await guardNotes();
      // Nothing about the owner goes to the agent on the internet, and the note-taker has the notes in its task.
      const notes = req.agent === 'researcher' || req.agent === 'note-taker' ? '' : notesBlock(memory.list());
      const mark = notes && createHash('sha1').update(notes).digest('hex');
      const s = Object.values(state.sessions).find((x) => x.id === req.sessionId);
      // A slash command works only at the start of the prompt.
      // Only these can write files. /code-review has the shell for git alone, but it is looked at too.
      const writes = (req.agent === 'implementer' && !req.readOnly) || req.agent === 'command';
      const documents = writes ? await readSensitive({ root, cfg }) : undefined;
      const changed = req.resume && (s?.notes ?? '') !== mark && !req.prompt.startsWith('/');
      try {
        const reply = await callAgent({ ...req, notes, prompt: changed ? [NEW_NOTES, notes || 'There are no notes now.', req.prompt].join('\n\n') : req.prompt });
        if (s) s.notes = mark;
        return reply;
      } catch (e) {
        // Only when the limit came without an event that names its reset.
        const known = [limits.fiveHour, limits.weekly].some((w) => w?.rejected && w.resetsAt > Date.now());
        if (e instanceof AgentError && e.limit && !known) limits = { ...limits, ...limitsFromText(e.message) };
        throw e;
      } finally {
        await guardNotes();
        if (documents && !calls.signal.aborted) await guardSensitive({ root, cfg }, state, documents, ui.ask);
      }
    },
    limits: () => limits,
    waitUntil: ui.waitUntil,
    verify: () => runCheck(root, branchDir(root, cfg, state.branch), 'verify', cfg.verify),
    // New files are part of the diff itself, generated files are left out, and so are the notes, which every agent has anyway.
    async diff() {
      return `\`\`\`diff\n${await workingDiff(root, await base(), [...cfg.debate.diffExclude, `${PROJECT_NOTES}/**`])}\n\`\`\``;
    },
    async changedPaths() {
      return (await changedPaths(root, await base())).filter((f) => !f.startsWith(`${PROJECT_NOTES}/`));
    },
    skillText: (names) => skillText(root, o.pluginRoot, names),
    ask: ui.ask,
    answer: ui.answer,
    confirm: ui.confirm,
    questions: {
      later: () => WAYS.find((w) => w === loadConfig(root).questions.later) ?? '',
      remember: (later) => void mergeConfig(root, { questions: { later } }),
      add: (q, way) =>
        addQuestion(root, {
          question: q.question,
          options: q.options,
          branch: state.planning?.documents ? PROJECT : state.branch,
          blocks: way === 'wait',
          why: q.why ?? '',
          sensitive: q.sensitive && q.sensitive !== 'no' ? q.sensitive : '',
          now: nowText(q, way, state.planning?.documents ? PROJECT : state.phase),
        }),
      answer: (id) => openQuestions(root).find((e) => e.id === id)?.answer ?? '',
      close: (id) => closeQuestion(root, id),
    },
    memory,
    newId: randomUUID,
    async save(s) {
      save(s);
    },
    log: ui.log,
  };
  const letSleep = o.keepAwake ? keepAwake(ui.log) : () => {};
  try {
    return await work(ui.watch?.(deps, state) ?? deps);
  } finally {
    // One reviewer can end the debate while the other still runs; it must not go on in the background.
    calls.abort();
    letSleep();
  }
}

