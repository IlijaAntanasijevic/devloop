// Debate loop for one feature branch: `devloop debate <plan.md>` from inside the project.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { callClaude } from './claude.ts';
import { newState, runDebate } from './loop.ts';
import { parsePlan } from './plan.ts';
import { projectText } from './prompts.ts';
import { renderReport } from './report.ts';
import { skillText } from './skills.ts';
import { terminal } from './terminal.ts';
import type { Deps, State } from './types.ts';

const sh = promisify(execFile);
const git = async (root: string, ...args: string[]) => (await sh('git', args, { cwd: root, maxBuffer: 64 << 20 })).stdout.trim();
const VERIFY_TAIL_LINES = 200;
const DIFF_EXCLUDE = [':(exclude)**/package-lock.json', ':(exclude)**/packages.lock.json'];

// Returns the exit code: 0 done, 1 cannot start, 2 stopped.
export async function debate(planArg: string, pluginRoot: string): Promise<number> {
  const root = await git(process.cwd(), 'rev-parse', '--show-toplevel');
  const cfg = loadConfig(root);
  if (!cfg.verify) {
    console.error(`U ${CONFIG_FILE} nema verify komande; pokreni /devloop:init u ovom projektu.`);
    return 1;
  }
  const branch = await git(root, 'branch', '--show-current');
  if (!branch || branch === cfg.mainBranch) {
    console.error(`Debate loop radi samo na feature grani, ne na ${cfg.mainBranch}.`);
    return 1;
  }
  const planText = await readFile(resolve(process.cwd(), planArg), 'utf8');
  const plan = parsePlan(planText, cfg.plan);

  const dir = join(root, cfg.debate.dir, branch);
  await mkdir(dir, { recursive: true });
  const statePath = join(dir, 'state.json');
  const reportPath = join(dir, 'report.md');

  const term = terminal(process.stdin, process.stdout);

  let state: State = newState(planText, branch, { project: projectText(cfg), maxRounds: cfg.debate.maxRounds, budgetStepUsd: cfg.debate.budgetStepUsd });
  try {
    const saved: State = JSON.parse(await readFile(statePath, 'utf8'));
    if ((await term.ask(`Postoji započet debate na grani ${branch} (faza ${saved.phase}, runda ${saved.round}).`, { n: 'nastavi', i: 'kreni ispočetka' })) === 'n') state = saved;
  } catch {
    // no saved state: fresh start
  }

  const base = () => git(root, 'merge-base', cfg.mainBranch, 'HEAD');

  const deps: Deps = {
    callAgent: callClaude(root, { pluginDir: pluginRoot, model: cfg.debate.model, effort: cfg.debate.effort }),
    async verify() {
      return new Promise((done) => {
        const child = spawn(cfg.verify, { cwd: root, shell: true });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (out += d));
        child.on('close', (code) => done({ ok: code === 0, output: out.split('\n').slice(-VERIFY_TAIL_LINES).join('\n') }));
      });
    },
    async diff() {
      const b = await base();
      const tracked = await git(root, 'diff', b, '--', '.', ...DIFF_EXCLUDE);
      const untracked = await git(root, 'ls-files', '--others', '--exclude-standard');
      return `\`\`\`diff\n${tracked}\n\`\`\`\n\nNovi fajlovi (nisu u diff-u, pročitaj ih): ${untracked ? '\n' + untracked : 'nema'}`;
    },
    async changedPaths() {
      const b = await base();
      const tracked = await git(root, 'diff', '--name-only', b);
      const untracked = await git(root, 'ls-files', '--others', '--exclude-standard');
      return [tracked, untracked].join('\n').split('\n').filter(Boolean);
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
  term.close();
  console.log(`\nIshod: ${result.phase}${result.stopReason ? ` (${result.stopReason})` : ''}\nIzveštaj: ${reportPath}`);
  return result.phase === 'done' ? 0 : 2;
}
