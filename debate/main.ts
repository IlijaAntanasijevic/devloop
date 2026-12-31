// Debate loop for one feature branch: `devloop debate [options] <plan.md>` from inside the project.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { USAGE, parseCli } from './args.ts';
import type { Cli, Effort } from './args.ts';
import { keepAwake } from './awake.ts';
import { callClaude } from './claude.ts';
import { branchBase, changedPaths, workingDiff } from './diff.ts';
import type { Listener } from './events.ts';
import { limitsFromText, readLimits } from './limits.ts';
import { commitMessage, newState, runDebate } from './loop.ts';
import { parsePlan } from './plan.ts';
import { riskyTopics } from './profile.ts';
import { projectText } from './prompts.ts';
import { nextSteps, renderReport } from './report.ts';
import { skillText } from './skills.ts';
import { renderStats } from './stats.ts';
import { terminal } from './terminal.ts';
import { AgentError, Pause, Stop } from './types.ts';
import type { Deps, Limits, Profile, State } from './types.ts';
import { checkText, runCheck } from './verify.ts';

const sh = promisify(execFile);
const git = async (root: string, ...args: string[]) => (await sh('git', args, { cwd: root, maxBuffer: 64 << 20 })).stdout.trim();
const works = (root: string, ...args: string[]) => git(root, ...args).then(() => true, () => false);

const projectDir = () => git(process.cwd(), 'rev-parse', '--show-toplevel');
const branchDir = (root: string, cfg: { debate: { dir: string } }, branch: string) => join(root, cfg.debate.dir, branch);

// /security-review compares with origin/HEAD. Without it the review looks at nothing, and the debate would still end as done.
export async function originHeadProblem(root: string, mainBranch: string): Promise<string | null> {
  if (await works(root, 'rev-parse', '--verify', '--quiet', 'origin/HEAD^{commit}')) return null;
  const fix = (await works(root, 'remote', 'get-url', 'origin')) ? 'git remote set-head origin --auto' : `git symbolic-ref refs/remotes/origin/HEAD refs/heads/${mainBranch}`;
  return `There is no origin/HEAD, so /security-review would have nothing to compare the changes with. Run this once, then start again:\n  ${fix}`;
}

// `devloop check` and `devloop verify`: the project's command with short output and a full log. Returns the exit code.
export async function check(name: 'check' | 'verify'): Promise<number> {
  const root = await projectDir();
  const cfg = loadConfig(root);
  const command = (name === 'check' && cfg.check) || cfg.verify;
  if (!command) {
    console.error(`${CONFIG_FILE} has no ${name} command; run /devloop:init in this project.`);
    return 1;
  }
  const result = await runCheck(root, branchDir(root, cfg, (await git(root, 'branch', '--show-current')) || 'detached'), name, command);
  console.log(checkText(name, result));
  return result.ok ? 0 : 1;
}

// `devloop stats [branch]`
export async function stats(branch?: string): Promise<number> {
  const root = await projectDir();
  const name = branch ?? (await git(root, 'branch', '--show-current'));
  const path = join(branchDir(root, loadConfig(root), name), 'state.json');
  let state: State;
  try {
    state = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    console.error(`No readable debate for branch "${name}": ${(e as Error).message}`);
    return 1;
  }
  if (!state.calls) {
    console.error('This debate was made by an older devloop, which did not record the calls.');
    return 1;
  }
  console.log(renderStats(state));
  return 0;
}

// `problem` is why a debate cannot start here; `saved` is the state of the branch's last debate.
export type Project = { root: string; cfg: ReturnType<typeof loadConfig>; branch: string; dir: string; problem: string | null; saved?: State };

export async function openProject(): Promise<Project> {
  const root = await projectDir();
  const cfg = loadConfig(root);
  const branch = await git(root, 'branch', '--show-current');
  const dir = branchDir(root, cfg, branch);
  let problem: string | null;
  if (!cfg.verify) problem = `${CONFIG_FILE} has no verify command; run /devloop:init in this project.`;
  else if (!branch || branch === cfg.mainBranch) problem = `The debate loop runs only on a feature branch, not on ${cfg.mainBranch}.`;
  else problem = await originHeadProblem(root, cfg.mainBranch);
  let saved: State | undefined;
  try {
    if (branch) saved = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
  } catch {
    // no saved state: fresh start
  }
  return { root, cfg, branch, dir, problem, saved };
}

export function unknownProfile(cfg: Project['cfg'], name: string): string | null {
  const known = Object.keys(cfg.debate.profiles);
  return known.includes(name) ? null : `Unknown profile "${name}"; use one of: ${known.join(', ')}.`;
}

export function freshState(p: Project, pluginRoot: string, planText: string, planPath: string, profile: string): State {
  const { maxRounds, budgetStepUsd } = p.cfg.debate;
  const profiles: Record<string, Profile> = p.cfg.debate.profiles;
  const project = projectText(p.cfg, `node "${join(pluginRoot, 'bin/devloop.mjs')}"`);
  return { ...newState(planText, p.branch, { project, maxRounds, budgetStepUsd, profile, agents: profiles[profile] }), planPath };
}

// What a debate shows and asks; the plain terminal and the full-screen one both implement it.
export type Ui = Pick<Deps, 'ask' | 'answer' | 'log' | 'waitUntil'> & {
  listen(name: string): Omit<Listener, 'limits'>;
  // Lets the terminal follow the calls, the checks and the saved state, and pause the debate.
  watch?(deps: Deps, state: State): Deps;
};
export type RunOptions = { pluginRoot: string; keepAwake: boolean; effort?: Effort; securityEffort?: Effort };
export type Outcome = { code: number; text: string };

// Runs a debate to its end or pause. Exit code 0 done, 2 stopped or paused.
export async function run(p: Project, state: State, o: RunOptions, ui: Ui): Promise<Outcome> {
  const { root, cfg, dir } = p;
  const { paths } = parsePlan(state.plan, cfg.plan);
  await mkdir(dir, { recursive: true });
  const statePath = join(dir, 'state.json');
  const reportPath = join(dir, 'report.md');

  const calls = new AbortController();
  let limits: Limits = {};
  const callAgent = callClaude(root, { pluginDir: o.pluginRoot, effortAll: o.effort, securityEffort: o.securityEffort, signal: calls.signal }, (name) => ({
    ...ui.listen(name),
    limits: (info) => (limits = readLimits(info, limits)),
  }));
  const base = () => branchBase(root, cfg.mainBranch);

  let deps: Deps = {
    async callAgent(req) {
      try {
        return await callAgent(req);
      } catch (e) {
        // Only when the limit came without an event that names its reset.
        const known = [limits.fiveHour, limits.weekly].some((w) => w?.rejected && w.resetsAt > Date.now());
        if (e instanceof AgentError && e.limit && !known) limits = { ...limits, ...limitsFromText(e.message) };
        throw e;
      }
    },
    limits: () => limits,
    waitUntil: ui.waitUntil,
    verify: () => runCheck(root, dir, 'verify', cfg.verify),
    // New files are part of the diff itself, generated files are left out.
    async diff() {
      return `\`\`\`diff\n${await workingDiff(root, await base(), cfg.debate.diffExclude)}\n\`\`\``;
    },
    async changedPaths() {
      return changedPaths(root, await base());
    },
    skillText: (names) => skillText(root, o.pluginRoot, names),
    ask: ui.ask,
    answer: ui.answer,
    newId: randomUUID,
    async save(s) {
      // Written aside and renamed, so a crash never leaves half a state; synchronous, because both reviewers save.
      writeFileSync(`${statePath}.tmp`, JSON.stringify(s, null, 2));
      renameSync(`${statePath}.tmp`, statePath);
      writeFileSync(reportPath, renderReport(s));
    },
    log: ui.log,
  };
  deps = ui.watch?.(deps, state) ?? deps;

  const letSleep = o.keepAwake ? keepAwake(ui.log) : () => {};
  try {
    const result = await runDebate(state, paths, deps, cfg.skills);
    let next = '';
    if (result.phase === 'done') {
      try {
        next = nextSteps(result, state.planPath || 'of this debate', cfg.docs.rules, await commitMessage(result, deps, cfg.git));
      } catch (e) {
        if (!(e instanceof Stop || e instanceof Pause)) throw e;
        next = `The commit message proposal was skipped: ${e.message}`;
      }
    }
    return { code: result.phase === 'done' ? 0 : 2, text: `Outcome: ${result.phase}${result.stopReason ? ` (${result.stopReason})` : ''}\nReport: ${reportPath}${next ? `\n\n${next}` : ''}` };
  } catch (e) {
    if (!(e instanceof Pause)) throw e;
    return { code: 2, text: `Paused: ${e.message}.\nEverything so far is saved. To go on, start devloop again and choose resume.` };
  } finally {
    // One reviewer can end the debate while the other still runs; it must not go on in the background.
    calls.abort();
    letSleep();
  }
}

// The options, or an exit code when there is nothing to run.
export function readCli(argv: string[]): Exclude<Cli, { help: true }> | number {
  try {
    const cli = parseCli(argv);
    if (!cli.help) return cli;
    console.log(USAGE);
    return 0;
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${USAGE}`);
    return 1;
  }
}

// `devloop debate --plain`. Returns the exit code: 0 done, 1 cannot start, 2 stopped or paused.
export async function debate(argv: string[], pluginRoot: string): Promise<number> {
  const cli = readCli(argv);
  if (typeof cli === 'number') return cli;
  const { profile: profileArg, effort, securityEffort } = cli;

  const p = await openProject();
  const profiles: Record<string, Profile> = p.cfg.debate.profiles;
  const configured = profileArg ?? p.cfg.debate.profile;
  const problem = unknownProfile(p.cfg, configured) ?? p.problem;
  if (problem) {
    console.error(problem);
    return 1;
  }
  const planPath = resolve(process.cwd(), cli.plan);
  const planText = await readFile(planPath, 'utf8');
  parsePlan(planText, p.cfg.plan);
  const fresh = (profile: string) => freshState(p, pluginRoot, planText, relative(p.root, planPath), profile);

  const term = terminal(process.stdin, process.stdout);
  if (effort) term.log(`Effort: ${effort} for every agent (--effort).`);
  if (securityEffort) term.log(`Effort: ${securityEffort} for reviewer-security and /security-review (--security-effort).`);

  const { saved } = p;
  let state: State;
  if (saved && (await term.ask(`There is a started debate on branch ${p.branch} (phase ${saved.phase}, round ${saved.round}).`, { r: 'resume', f: 'start fresh' })) === 'r') {
    // The defaults fill what a state from an older devloop does not have; --profile changes the rest of a resumed debate.
    state = { ...fresh(configured), ...saved };
    if (profileArg) Object.assign(state, { profile: profileArg, agents: structuredClone(profiles[profileArg]), switched: undefined });
  } else {
    const risky = profileArg || configured === 'max' ? [] : riskyTopics(planText);
    const max = risky.length > 0 && (await term.ask(`The plan touches ${risky.join(', ')}. The Max profile is suggested for that.`, { m: 'use max', k: `keep ${configured}` })) === 'm';
    state = fresh(max ? 'max' : configured);
  }
  term.log(`Profile: ${state.profile}. ${Object.entries(state.agents).map(([name, a]) => `${name} ${a.model} ${a.effort}`).join(', ')}.`);

  const ui: Ui = { ...term, listen: (name) => ({ tool: (line) => term.activity(`${name}: ${line}`) }) };
  const { code, text } = await run(p, state, { pluginRoot, keepAwake: p.cfg.debate.keepAwake, effort, securityEffort }, ui);
  term.close();
  console.log(`\n${text}`);
  return code;
}
