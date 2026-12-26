// Debate loop for one feature branch: `devloop debate [options] <plan.md>` from inside the project.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { USAGE, parseCli } from './args.ts';
import type { Cli } from './args.ts';
import { keepAwake } from './awake.ts';
import { callClaude } from './claude.ts';
import { changedPaths, workingDiff } from './diff.ts';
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

// Returns the exit code: 0 done, 1 cannot start, 2 stopped or paused.
export async function debate(argv: string[], pluginRoot: string): Promise<number> {
  let cli: Cli;
  try {
    cli = parseCli(argv);
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${USAGE}`);
    return 1;
  }
  if (cli.help) {
    console.log(USAGE);
    return 0;
  }
  const { plan: planArg, profile: profileArg, effort, securityEffort } = cli;

  const root = await projectDir();
  const cfg = loadConfig(root);
  if (!cfg.verify) {
    console.error(`${CONFIG_FILE} has no verify command; run /devloop:init in this project.`);
    return 1;
  }
  const branch = await git(root, 'branch', '--show-current');
  if (!branch || branch === cfg.mainBranch) {
    console.error(`The debate loop runs only on a feature branch, not on ${cfg.mainBranch}.`);
    return 1;
  }
  const profiles: Record<string, Profile> = cfg.debate.profiles;
  const configured = profileArg ?? cfg.debate.profile;
  if (!Object.hasOwn(profiles, configured)) {
    console.error(`Unknown profile "${configured}"; use one of: ${Object.keys(profiles).join(', ')}.`);
    return 1;
  }
  const noOriginHead = await originHeadProblem(root, cfg.mainBranch);
  if (noOriginHead) {
    console.error(noOriginHead);
    return 1;
  }
  const planText = await readFile(resolve(process.cwd(), planArg), 'utf8');
  const plan = parsePlan(planText, cfg.plan);

  const dir = branchDir(root, cfg, branch);
  await mkdir(dir, { recursive: true });
  const statePath = join(dir, 'state.json');
  const reportPath = join(dir, 'report.md');

  const term = terminal(process.stdin, process.stdout);
  if (effort) term.log(`Effort: ${effort} for every agent (--effort).`);
  if (securityEffort) term.log(`Effort: ${securityEffort} for reviewer-security and /security-review (--security-effort).`);

  const fresh = (profile: string) =>
    newState(planText, branch, {
      project: projectText(cfg, `node "${join(pluginRoot, 'bin/devloop.mjs')}"`),
      maxRounds: cfg.debate.maxRounds,
      budgetStepUsd: cfg.debate.budgetStepUsd,
      profile,
      agents: profiles[profile],
    });
  let saved: State | undefined;
  try {
    saved = JSON.parse(await readFile(statePath, 'utf8'));
  } catch {
    // no saved state: fresh start
  }
  let state: State;
  if (saved && (await term.ask(`There is a started debate on branch ${branch} (phase ${saved.phase}, round ${saved.round}).`, { r: 'resume', f: 'start fresh' })) === 'r') {
    // The defaults fill what a state from an older devloop does not have; --profile changes the rest of a resumed debate.
    state = { ...fresh(configured), ...saved };
    if (profileArg) Object.assign(state, { profile: profileArg, agents: structuredClone(profiles[profileArg]), switched: undefined });
  } else {
    const risky = profileArg || configured === 'max' ? [] : riskyTopics(planText);
    const max = risky.length > 0 && (await term.ask(`The plan touches ${risky.join(', ')}. The Max profile is suggested for that.`, { m: 'use max', k: `keep ${configured}` })) === 'm';
    state = fresh(max ? 'max' : configured);
  }
  term.log(`Profile: ${state.profile}. ${Object.entries(state.agents).map(([name, a]) => `${name} ${a.model} ${a.effort}`).join(', ')}.`);

  let limits: Limits = {};
  const callAgent = callClaude(root, { pluginDir: pluginRoot, effortAll: effort, securityEffort }, (name) => ({
    tool: (line) => term.activity(`${name}: ${line}`),
    limits: (info) => (limits = readLimits(info, limits)),
  }));
  const base = () => git(root, 'merge-base', cfg.mainBranch, 'HEAD');

  const deps: Deps = {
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
    waitUntil: term.waitUntil,
    verify: () => runCheck(root, dir, 'verify', cfg.verify),
    // New files are part of the diff itself, generated files are left out.
    async diff() {
      return `\`\`\`diff\n${await workingDiff(root, await base(), cfg.debate.diffExclude)}\n\`\`\``;
    },
    async changedPaths() {
      return changedPaths(root, await base());
    },
    skillText: (names) => skillText(root, pluginRoot, names),
    ask: term.ask,
    answer: term.answer,
    newId: randomUUID,
    async save(s) {
      // Written aside and renamed, so a crash never leaves half a state; synchronous, because both reviewers save.
      writeFileSync(`${statePath}.tmp`, JSON.stringify(s, null, 2));
      renameSync(`${statePath}.tmp`, statePath);
      writeFileSync(reportPath, renderReport(s));
    },
    log: term.log,
  };

  if (cfg.debate.keepAwake) keepAwake(term.log);
  let result: State;
  try {
    result = await runDebate(state, plan.paths, deps, cfg.skills);
  } catch (e) {
    if (!(e instanceof Pause)) throw e;
    term.close();
    console.log(`\nPaused: ${e.message}.\nEverything so far is saved. Start the same command after that and choose resume.`);
    return 2;
  }
  let next = '';
  if (result.phase === 'done') {
    try {
      next = nextSteps(result, planArg, cfg.docs.rules, await commitMessage(result, deps, cfg.git));
    } catch (e) {
      if (!(e instanceof Stop || e instanceof Pause)) throw e;
      next = `The commit message proposal was skipped: ${e.message}`;
    }
  }
  term.close();
  console.log(`\nOutcome: ${result.phase}${result.stopReason ? ` (${result.stopReason})` : ''}\nReport: ${reportPath}${next ? `\n\n${next}` : ''}`);
  return result.phase === 'done' ? 0 : 2;
}
