// Debate loop for one feature branch: `devloop debate [options] <plan.md>` from inside the project.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { PROJECT, QUESTIONS_FILE, closeQuestion, concerns, openQuestions, planPath, planWaits, settleFiles } from '../plan/questions.ts';
import { memoryCommand } from '../plan/memory.ts';
import { isShort, markShort } from '../plan/file.ts';
import { afterDebate } from '../plan/notes.ts';
import { goesOver } from '../plan/roadmap.ts';
import { compareBefore, finalAnswer, planBranchOf } from '../plan/run.ts';
import { matchSkills } from '../plan/skills.ts';
import { USAGE, parseCli } from './args.ts';
import type { Cli } from './args.ts';
import { branchBase, changedCounts } from './diff.ts';
import { commitMessage, runDebate, startFull } from './loop.ts';
import { parsePlan } from './plan.ts';
import { riskyTopics } from './profile.ts';
import { branchDir, freshState, git, notesText, isShortByDefault, openProject, planStatePath, projectDir, projectStatePath, readRoadmap, readState, unknownProfile, withDeps, writeState } from './project.ts';
import type { FullUi, Outcome, Project, RunOptions, Ui } from './project.ts';
import { nextSteps, renderReport } from './report.ts';
import { afterReview } from './review.ts';
import { skillNames } from './skills.ts';
import { renderStats } from './stats.ts';
import { terminal } from './terminal.ts';
import { Pause, Stop } from './types.ts';
import type { Profile, State } from './types.ts';
import { checkText, runCheck } from './verify.ts';

// `devloop check` and `devloop verify`: the project's command with short output and a full log. Returns the exit code.
export async function check(name: 'check' | 'verify'): Promise<number> {
  const root = await projectDir();
  const cfg = loadConfig(root);
  const command = (name === 'check' && cfg.check) || cfg.verify;
  if (!command) {
    console.error(`${CONFIG_FILE} has no ${name} command; choose "Setup" on the first screen of devloop, or run /devloop:init in a Claude session.`);
    return 1;
  }
  const result = await runCheck(root, branchDir(root, cfg, (await git(root, 'branch', '--show-current')) || 'detached'), name, command);
  console.log(checkText(name, result));
  return result.ok ? 0 : 1;
}

// `devloop stats [branch]`, or `devloop stats project` for the documents of the project.
export async function stats(branch?: string): Promise<number> {
  const root = await projectDir();
  const cfg = loadConfig(root);
  const name = branch ?? (await git(root, 'branch', '--show-current'));
  const path = join(branchDir(root, cfg, name), 'state.json');
  const planning = await readState(name === PROJECT ? projectStatePath({ root, cfg }) : planStatePath({ root, cfg }, name));
  const state = (await readState(path)) ?? planning;
  if (!state) {
    console.error(`No readable debate or plan for branch "${name}" in ${path}.`);
    return 1;
  }
  if (!state.calls) {
    console.error('This debate was made by an older devloop, which did not record the calls.');
    return 1;
  }
  console.log([...(planning && planning !== state ? [renderStats(planning)] : []), renderStats(state)].join('\n\n'));
  return 0;
}

// `devloop plan check <plan.md>`: for /devloop:plan, which writes the files by hand.
export async function planCheck(path: string): Promise<number> {
  const root = await projectDir();
  const cfg = loadConfig(root);
  try {
    const { paths } = parsePlan(await readFile(path, 'utf8'), cfg.plan);
    const branch = planBranchOf(relative(root, resolve(path)));
    const waiting = openQuestions(root).filter((e) => concerns(e, branch) && e.blocks);
    console.log([
      `Paths: ${paths.join(', ')}`,
      `Skills of the implementer: ${skillNames(cfg.skills, 'implementer', paths).join(', ') || 'none'}`,
      `Skills of the critic: ${skillNames(cfg.skills, 'critic', paths).join(', ') || 'none'}`,
      waiting.length ? `Unfinished: ${waiting.map((e) => e.id).join(', ')} in ${QUESTIONS_FILE} blocks the debate.` : 'Ready for the debate.',
    ].join('\n'));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}

export { notesText };
// `devloop memory [add|edit|remove]`. Returns the exit code.
export async function memory(argv: string[]): Promise<number> {
  try {
    // Outside a git repo there are only the habits.
    console.log(memoryCommand(await projectDir().catch(() => ''), argv));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}

// Runs a debate to its end or pause. Exit code 0 done, 1 cannot start, 2 stopped or paused.
export async function run(p: Project, state: State, o: RunOptions, ui: Ui): Promise<Outcome> {
  const { root, cfg } = p;
  const mine = () => openQuestions(root).filter((e) => concerns(e, state.branch));
  const reportPath = join(p.dir, 'report.md');
  if (state.phase === 'implementation' && !state.rounds.length) {
    const about = [state.branch, planBranchOf(state.planPath ?? '')];
    const own = openQuestions(root).filter((e) => about.some((b) => concerns(e, b)));
    const waiting = own.filter((e) => e.blocks && (planWaits(e) || !e.answer));
    if (waiting.length) return { code: 1, text: `This debate cannot start: ${waiting.map((e) => `${e.id} ${e.question}`).join('; ')}\nAnswer under "Open questions" on the first screen or in ${QUESTIONS_FILE}${waiting.some(planWaits) ? ', then continue the plan' : ''}.` };
    try {
      state.plan = await compareBefore(p, state, o, ui);
    } catch (e) {
      if (!(e instanceof Pause || e instanceof Stop)) throw e;
      return { code: 2, text: `The debate did not start: ${e.message}.\nThe plan is compared with the changed code first. Start again to go on.` };
    }
    // Answered after an earlier debate of this branch, or for a merged branch whose change this one makes.
    for (const e of own.filter((x) => x.answer)) {
      state.answers.push({ phase: state.phase, round: 1, agent: 'planner', question: e.question, answer: finalAnswer(e) });
      if (e.blocks) closeQuestion(root, e.id);
    }
  }
  const { paths } = parsePlan(state.plan, cfg.plan);
  const save = (s: State) => {
    writeState(join(p.dir, 'state.json'), s);
    writeFileSync(reportPath, renderReport(s, mine()));
  };
  const outcome = await withDeps(p, state, o, ui, save, async (deps): Promise<Outcome> => {
    try {
      const result = await runDebate(state, paths, deps, cfg.skills);
      settleFiles(root, state.branch, result.phase === 'done');
      let next = '';
      if (result.phase === 'done') {
        try {
          next = nextSteps(result, state.planPath || 'of this debate', cfg.docs.rules, await commitMessage(result, deps, cfg.git), mine());
        } catch (e) {
          if (!(e instanceof Stop || e instanceof Pause)) throw e;
          next = `The commit message proposal was skipped: ${e.message}`;
        }
        // In the plan, so that it is in git with the code.
        const over = state.mvp ? [] : goesOver(readRoadmap(root, cfg), state.branch).map(planPath);
        for (const path of [...(state.planPath ? [state.planPath] : []), ...over].map((f) => join(root, f)).filter((f) => existsSync(f))) {
          const text = readFileSync(path, 'utf8');
          const now = markShort(text, !!state.mvp);
          if (now !== text) writeFileSync(path, now);
        }
        const look = await afterReview(p, result).catch((e: Error) => `The review points could not be counted: ${e.message}`);
        next = [look, next, await afterDebate(p, result, deps, ui)].filter(Boolean).join('\n\n');
      }
      save(result);
      return { code: result.phase === 'done' ? 0 : 2, report: true, text: `Outcome: ${result.phase}${result.stopReason ? ` (${result.stopReason})` : ''}\nReport: ${reportPath}${next ? `\n\n${next}` : ''}` };
    } catch (e) {
      if (!(e instanceof Pause)) throw e;
      return { code: 2, report: true, text: `Paused: ${e.message}.\nEverything so far is saved. To go on, start devloop again and choose resume.` };
    }
  });
  // A late answer is a small change, so the skills wait for the next whole debate.
  const skills = outcome.code || state.late || !('pick' in ui) ? '' : await matchSkills(p, state.branch, o, ui as FullUi);
  return skills ? { ...outcome, text: `${outcome.text}\n\n${skills}` } : outcome;
}

// A branch that had only the short debate, by its saved state, or on another computer by the line in its plan.
export function canFinish({ root, branch, saved, problem }: Project): boolean {
  if (problem) return false;
  if (saved) return saved.phase === 'done' && !!saved.mvp;
  const path = join(root, planPath(branch));
  return existsSync(path) && isShort(readFileSync(path, 'utf8'));
}

// The steps the short debate skipped, on the code as it is now.
export async function finishReview(p: Project, o: RunOptions, ui: Ui): Promise<Outcome> {
  const { root, cfg, branch } = p;
  if (!(await changedCounts(root, await branchBase(root, cfg.mainBranch), cfg.debate.diffExclude)).length) return { code: 0, text: `${branch} has no changes against ${cfg.mainBranch} any more, so there is nothing to review here. For merged code choose "Go on from the MVP" on the first screen.` };
  const path = planPath(branch);
  const state = p.saved ?? freshState(p, o.pluginRoot, readFileSync(join(root, path), 'utf8'), path, cfg.debate.profile, false);
  return run(p, startFull(state, cfg.debate.maxRounds), o, ui);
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
  const fresh = (profile: string, mvp?: boolean) => freshState(p, pluginRoot, planText, relative(p.root, planPath), profile, mvp);

  const term = terminal(process.stdin, process.stdout);
  if (effort) term.log(`Effort: ${effort} for every agent (--effort).`);
  if (securityEffort) term.log(`Effort: ${securityEffort} for reviewer-security and /security-review (--security-effort).`);

  const { saved } = p;
  let state: State;
  if (saved && (await term.ask(`There is a started debate on branch ${p.branch} (phase ${saved.phase}, round ${saved.round}).`, { r: 'resume', f: 'start fresh' })) === 'r') {
    // The defaults fill what a state from an older devloop does not have; --profile changes the rest of a resumed debate.
    state = { ...fresh(configured, !!saved.mvp), ...saved };
    if (profileArg) Object.assign(state, { profile: profileArg, agents: structuredClone(profiles[profileArg]), switched: undefined });
  } else {
    const topics = riskyTopics(planText);
    const risky = profileArg || configured === 'max' ? [] : topics;
    const short = isShortByDefault(p) && !(topics.length && (await term.ask(`This project is an MVP, so its debates are short. The plan touches ${topics.join(', ')}, and the full debate is suggested for that.`, { f: 'full debate', k: 'keep the short one' })) === 'f');
    const max = risky.length > 0 && (await term.ask(`The plan touches ${risky.join(', ')}. The Max profile is suggested for that.`, { m: 'use max', k: `keep ${configured}` })) === 'm';
    state = fresh(max ? 'max' : configured, short);
  }
  term.log(`Profile: ${state.profile}. ${Object.entries(state.agents).map(([name, a]) => `${name} ${a.model} ${a.effort}`).join(', ')}.`);

  const ui: Ui = { ...term, listen: (name) => ({ tool: (line) => term.activity(`${name}: ${line}`) }) };
  const { code, text } = await run(p, state, { pluginRoot, keepAwake: p.cfg.debate.keepAwake, showCost: p.cfg.debate.showCost, effort, securityEffort }, ui);
  term.close();
  console.log(`\n${text}`);
  return code;
}
