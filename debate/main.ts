// Debate loop for one feature branch: `devloop debate [options] <plan.md>` from inside the project.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { USAGE, parseCli } from './args.ts';
import type { Cli } from './args.ts';
import { callClaude } from './claude.ts';
import { changedPaths, workingDiff } from './diff.ts';
import { commitMessage, newState, runDebate } from './loop.ts';
import { parsePlan } from './plan.ts';
import { projectText } from './prompts.ts';
import { nextSteps, renderReport } from './report.ts';
import { skillText } from './skills.ts';
import { terminal } from './terminal.ts';
import { Stop } from './types.ts';
import type { Deps, State } from './types.ts';

const sh = promisify(execFile);
const git = async (root: string, ...args: string[]) => (await sh('git', args, { cwd: root, maxBuffer: 64 << 20 })).stdout.trim();
const VERIFY_TAIL_LINES = 200;

// Returns the exit code: 0 done, 1 cannot start, 2 stopped.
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
  const { plan: planArg, effort, securityEffort } = cli;

  const root = await git(process.cwd(), 'rev-parse', '--show-toplevel');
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
  const planText = await readFile(resolve(process.cwd(), planArg), 'utf8');
  const plan = parsePlan(planText, cfg.plan);

  const dir = join(root, cfg.debate.dir, branch);
  await mkdir(dir, { recursive: true });
  const statePath = join(dir, 'state.json');
  const reportPath = join(dir, 'report.md');

  const term = terminal(process.stdin, process.stdout);
  if (effort) term.log(`Effort: ${effort} for every agent (--effort).`);
  if (securityEffort) term.log(`Effort: ${securityEffort} for reviewer-security and /security-review (--security-effort).`);

  let state: State = newState(planText, branch, { project: projectText(cfg), maxRounds: cfg.debate.maxRounds, budgetStepUsd: cfg.debate.budgetStepUsd });
  try {
    const saved: State = JSON.parse(await readFile(statePath, 'utf8'));
    if ((await term.ask(`There is a started debate on branch ${branch} (phase ${saved.phase}, round ${saved.round}).`, { r: 'resume', f: 'start fresh' })) === 'r') state = saved;
  } catch {
    // no saved state: fresh start
  }

  const base = () => git(root, 'merge-base', cfg.mainBranch, 'HEAD');

  const deps: Deps = {
    callAgent: callClaude(root, { pluginDir: pluginRoot, model: cfg.debate.model, effort: cfg.debate.effort, effortAll: effort, securityEffort }),
    async verify() {
      return new Promise((done) => {
        const child = spawn(cfg.verify, { cwd: root, shell: true });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (out += d));
        child.on('close', (code) => done({ ok: code === 0, output: out.split('\n').slice(-VERIFY_TAIL_LINES).join('\n') }));
      });
    },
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
      await writeFile(statePath, JSON.stringify(s, null, 2));
      await writeFile(reportPath, renderReport(s));
    },
    log: term.log,
  };

  const result = await runDebate(state, plan.paths, deps, cfg.skills);
  let next = '';
  if (result.phase === 'done') {
    try {
      next = nextSteps(result, planArg, cfg.docs.rules, await commitMessage(result, deps, cfg.git));
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      next = `The commit message proposal was skipped: ${e.message}`;
    }
  }
  term.close();
  console.log(`\nOutcome: ${result.phase}${result.stopReason ? ` (${result.stopReason})` : ''}\nReport: ${reportPath}${next ? `\n\n${next}` : ''}`);
  return result.phase === 'done' ? 0 : 2;
}
