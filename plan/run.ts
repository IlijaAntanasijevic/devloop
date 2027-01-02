// What the first screen starts besides a debate: a new plan, an unfinished one, and the answer to an open question.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkBranch } from '../checks/commits.mjs';
import { loadConfig } from '../checks/config.mjs';
import { run } from '../debate/main.ts';
import { startLate } from '../debate/loop.ts';
import { branchDir, git, planStatePath, projectOf, readRoadmap, readState, withDeps, works, writeState } from '../debate/project.ts';
import type { Outcome, Project, RunOptions, Ui } from '../debate/project.ts';
import { Pause, Stop } from '../debate/types.ts';
import type { AgentConfig, State } from '../debate/types.ts';
import { mergeConfig } from '../init/init.mjs';
import { answerLines, bodyOf, decisionsOf, openLine, plannedOn, planFile, resolveDecision } from './file.ts';
import { applyLate, branchIntro, comparePlan, lateAnswer, nextJob, planBranch, planState } from './planning.ts';
import type { PlanDeps } from './planning.ts';
import { PROJECT_NOTES } from './memory.ts';
import { PLANS_DIR, QUESTIONS_FILE, changeQuestion, closeQuestion, concerns, markedFiles, openQuestions, parseQuestions, planPath, planWaits, removeMarks } from './questions.ts';
import type { OpenQuestion } from './questions.ts';
import { addBranch } from './roadmap.ts';
import type { RoadmapPhase } from './roadmap.ts';
import { applyRules, writeAll } from './rules.ts';
import { SCRIPT, VERIFY } from './setup.ts';

// Questions of the documents without which a branch cannot be planned.
export const heldBy = (open: OpenQuestion[], branch: string) => open.filter((e) => e.blocks && !e.answer && e.branch !== branch && concerns(e, branch));

export const planBranchOf = (path: string) => (path.startsWith(`${PLANS_DIR}/`) && path.endsWith('.md') ? path.slice(PLANS_DIR.length + 1, -3) : '');
export const hasPlan = (root: string, branch: string) => existsSync(join(root, planPath(branch)));

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

export const planningModel = (p: Project): AgentConfig => ({ model: p.cfg.plan.model, effort: p.cfg.plan.effort });
export const optionsOf = (p: Project, o: RunOptions, agent: AgentConfig) => ({ project: projectOf(p, o.pluginRoot), agent, budgetStepUsd: p.cfg.debate.budgetStepUsd });

// Runs a planning job with the project's files behind it. `path` is the plan file, when it is not the one named after the branch.
function withPlanDeps<T>(p: Project, state: State, o: RunOptions, ui: Ui, work: (d: PlanDeps) => Promise<T>, path?: string): Promise<T> {
  const { root } = p;
  const open = () => openQuestions(root);
  // Before the branch has a name there is nowhere to save. An answer to an open question is not continued, it is given again.
  const save = (s: State) => s.branch && s.planning!.job !== 'late' && writeState(planStatePath(p, s.branch), s);
  return withDeps(p, state, o, ui, save, (deps) =>
    work({
      ...deps,
      questions: { ...deps.questions, add: (q, way) => (way === 'wait' && state.planning!.job === 'late' ? '' : deps.questions.add(q, way)) },
      intro: branchIntro(readFileSync(join(o.pluginRoot, 'skills/plan/references/planning.md'), 'utf8'), p.cfg.plan, open),
      sections: p.cfg.plan,
      commit: () => git(root, 'rev-parse', '--short', 'HEAD'),
      open,
      writePlan: (branch, text) => write(join(root, path ?? planPath(branch)), text),
      checkRules(r) {
        try {
          applyRules(root, p.cfg.docs, r);
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      },
      writeRules(r) {
        const { files, docs } = applyRules(root, p.cfg.docs, r);
        writeAll(root, files);
        if (Object.keys(docs).length) {
          mergeConfig(root, { docs });
          p.cfg = loadConfig(root);
        }
        // The agents get the new files from the next session on.
        state.project = projectOf(p, o.pluginRoot);
      },
      branchForm: p.cfg.git.branch,
      checkBranch: (name) => checkBranch(name, p.cfg.git) ?? (/^[\w./-]+$/.test(name) && !name.includes('..') ? (hasPlan(root, name) ? `there is already a plan in ${planPath(name)}` : null) : 'not a usable branch name'),
      here: p.branch && p.branch !== p.cfg.mainBranch && !hasPlan(root, p.branch) ? p.branch : '',
    }),
  );
}

// A paused or stopped job is an outcome too.
export async function outcome(job: () => Promise<Outcome>, after: string): Promise<Outcome> {
  try {
    return await job();
  } catch (e) {
    if (e instanceof Pause) return { code: 2, text: `Paused: ${e.message}.\n${after}` };
    if (e instanceof Stop) return { code: 2, text: `Stopped: ${e.message}.\n${after}` };
    throw e;
  }
}

// Asked once per project, before its first plan.
export async function askLanguages(p: Project, ui: Ui) {
  const system = new Intl.DisplayNames(['en'], { type: 'language' }).of(Intl.DateTimeFormat().resolvedOptions().locale.split('-')[0])!;
  const options = [...new Set([system, 'English'])].map((label) => ({ label, description: label === system ? 'the language of this computer' : 'the language of most code and documents' }));
  const texts = { questions: 'In which language do the agents ask you questions in this project?', documents: 'In which language are the plans, rules and other documents of this project?' };
  for (const key of ['questions', 'documents'] as const) {
    if (p.cfg.language[key]) continue;
    const a = await ui.answer('devloop', { question: texts[key], options }, 1, 1);
    if (typeof a !== 'string') throw new Stop('you stopped at the language');
    mergeConfig(p.root, { language: { [key]: a.split(': ')[0].trim() } });
    p.cfg = loadConfig(p.root);
  }
}

// From the newer copy of the main branch, the local one or the one on origin.
async function freshMain(root: string, main: string, log: (line: string) => void): Promise<string> {
  if (!(await works(root, 'remote', 'get-url', 'origin'))) return main;
  if (!(await works(root, 'fetch', '--quiet', 'origin', main))) log(`origin did not answer, so the last known ${main} is used.`);
  const remote = `origin/${main}`;
  if (!(await works(root, 'rev-parse', '--verify', '--quiet', remote))) return main;
  return !(await works(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${main}`)) || (await works(root, 'merge-base', '--is-ancestor', main, remote)) ? remote : main;
}

// Moves to the plan's branch after a yes. Returns what the owner has to do when it did not happen.
export async function toBranch(p: Project, branch: string, ui: Pick<Ui, 'ask' | 'log'>): Promise<string | null> {
  const { root } = p;
  const main = p.cfg.mainBranch;
  if ((await git(root, 'branch', '--show-current')) === branch) return null;
  const exists = await works(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
  const n = (await git(root, 'status', '--porcelain', '-uall')).split('\n').filter(Boolean).length;
  const what = exists ? `Switch to the branch ${branch}?` : `Create the branch ${branch} from the latest ${main}?`;
  const a = await ui.ask(`${what} The debate runs there.${n ? ` The ${n} file(s) you have not committed, the new plan among them, come along.` : ''}`, { y: exists ? 'yes, switch' : 'yes, create it', n: 'no, I do it myself' });
  const base = exists ? '' : a === 'y' ? await freshMain(root, main, ui.log) : main;
  const args = exists ? ['switch', branch] : ['switch', '--no-track', '-c', branch, base];
  if (a === 'y') {
    try {
      await git(root, ...args);
      return null;
    } catch (e) {
      return `The branch was not changed: ${((e as { stderr?: string }).stderr || (e as Error).message).trim()}`;
    }
  }
  return `Before the debate:\n  git ${args.join(' ')}`;
}

const SAVED = 'Everything so far is saved. To go on, choose "Continue the plan" on the first screen.';

async function finished(p: Project, branch: string, ui: Ui): Promise<Outcome> {
  const path = planPath(branch);
  const todo = await toBranch(p, branch, ui);
  return todo ? { code: 0, text: `The plan is in ${path}.\n${todo}` } : { code: 0, text: `The plan is in ${path}.`, plan: path };
}

// The verify command of a new project does not exist yet; without it no debate of any branch could end.
const noVerify = ({ root, cfg }: Project) =>
  cfg.verify === VERIFY && !existsSync(join(root, SCRIPT))
    ? `\n\nThis branch also creates \`${SCRIPT}\`, which does not exist yet: \`${VERIFY}\` runs the build, lint and all tests from the root of the repo, stops at the first failure (\`set -euo pipefail\`) and ends with \`node tools/checks/actions-pinned.mjs\`.${cfg.check ? ` It also creates the quick command \`${cfg.check}\`, if it does not exist.` : ''} Put both into the criteria and the paths.`
    : '';

// No `branches` means a task in the owner's words.
export type PlanJob = { phase?: RoadmapPhase; branches: string[]; agent: AgentConfig };

export const newPlan = (p: Project, job: PlanJob, o: RunOptions, ui: Ui): Promise<Outcome> =>
  outcome(async () => {
    // The plan remembers the commit it was written on.
    if (!(await works(p.root, 'rev-parse', '--verify', '--quiet', 'HEAD'))) return { code: 1, text: 'This repo has no commit yet. Make the first one, then plan a branch.' };
    await askLanguages(p, ui);
    const { phase, branches } = job;
    const held = branches.flatMap((b) => heldBy(openQuestions(p.root), b).map((e) => `${b} waits for ${e.id} ${e.question}`));
    if (held.length) return { code: 1, text: `${held.join('\n')}\nAnswer under "Open questions" on the first screen, then plan the branch.` };
    let task = '';
    if (!branches.length) {
      const a = await ui.answer('devloop', { question: 'What should the branch do? Write what you know, also what it must not do.', options: [] }, 1, 1);
      if (typeof a !== 'string') throw new Stop('you stopped before the task');
      task = a;
    }
    // The first time in a phase: none of its branches has a plan yet, not even an unfinished one.
    const started = (b: string) => hasPlan(p.root, b) || p.unfinished.some((x) => x.branch === b);
    let shared = !!phase && !phase.branches.some(started);
    const ready: string[] = [];
    const waiting: string[] = [];
    for (const branch of branches.length ? branches : ['']) {
      const state = planState({ branch, task: `${task || `The branch \`${branch}\` from the roadmap.`}${noVerify(p)}`, roadmap: phase?.text ?? '', shared }, optionsOf(p, o, job.agent));
      // What the documents left open holds for this branch too, so its plan and code say so.
      if (branch) state.planning!.kept = openQuestions(p.root).filter((e) => !e.answer && e.needs?.includes(branch)).map(openLine);
      try {
        await withPlanDeps(p, state, o, ui, (d) => planBranch(state, d, p.cfg.skills));
        ready.push(state.branch);
      } catch (e) {
        // One plan that waits for an answer does not hold the others.
        if (!(e instanceof Pause) || branches.length < 2 || !openQuestions(p.root).some((x) => x.branch === branch && planWaits(x))) throw e;
        waiting.push(branch);
      }
      shared = false;
    }
    if (ready.length === 1 && !waiting.length) return finished(p, ready[0], ui);
    return {
      code: waiting.length ? 2 : 0,
      text: [`Plans ready: ${ready.map(planPath).join(', ') || 'none'}.`, ...(waiting.length ? [`Waiting for your answer: ${waiting.join(', ')}.`] : []), 'Start the debates one by one, each on its own branch from what you have merged.'].join('\n'),
    };
  }, SAVED);

export const continuePlan = (p: Project, branch: string, o: RunOptions, ui: Ui): Promise<Outcome> =>
  outcome(async () => {
    const text = read(join(p.root, planPath(branch)));
    const waiting = openQuestions(p.root).filter((e) => e.branch === branch && planWaits(e));
    let state = await readState(planStatePath(p, branch));
    if (!state || state.phase !== 'planning') {
      // Started on another computer: the draft and its questions are in git, the sessions are not.
      state = planState({ branch, task: `The branch \`${branch}\`.`, roadmap: '', shared: false }, optionsOf(p, o, planningModel(p)));
      Object.assign(state, { plan: bodyOf(text), pending: { 'implementer-planning-1': waiting.map((e, i) => ({ id: e.id, q: { question: e.question, options: e.options, blocks: true, why: e.why }, n: i + 1, total: waiting.length })) } });
      Object.assign(state.planning!, { done: ['draft'], kept: decisionsOf(text).filter((l) => !waiting.some((e) => l.startsWith(`- ${e.id} `))) });
    }
    const s = state;
    if (s.planning!.job === 'compare') {
      const changed = await changedSince(p.root, plannedOn(text) ?? '');
      await withPlanDeps(p, s, o, ui, (d) => comparePlan(s, changed, d, p.cfg.skills));
    } else {
      await withPlanDeps(p, s, o, ui, (d) => planBranch(s, d, p.cfg.skills));
    }
    return finished(p, branch, ui);
  }, SAVED);

// Committed changes outside the plans; null when the commit is not in this repo.
async function changedSince(root: string, commit: string): Promise<string[] | null> {
  if (!commit || !(await works(root, 'cat-file', '-e', `${commit}^{commit}`))) return null;
  return (await git(root, 'diff', '--name-only', commit, 'HEAD', '--', '.', `:!${PLANS_DIR}`, `:!${QUESTIONS_FILE}`, `:!${PROJECT_NOTES}`, ':!.claude/devloop.json')).split('\n').filter(Boolean);
}

// The text of the plan the debate starts with. A plan without `Planned on` was not made by devloop and stays as it is.
export async function compareBefore(p: Project, debate: State, o: RunOptions, ui: Ui): Promise<string> {
  const { plan, planPath: path = '' } = debate;
  const commit = plannedOn(plan);
  const changed = commit ? await changedSince(p.root, commit) : [];
  if (changed && !changed.length) return plan;
  const branch = planBranchOf(path) || debate.branch;
  const old = await readState(planStatePath(p, branch));
  const state = old?.phase === 'planning' && old.planning!.job === 'compare'
    ? old
    : nextJob(old ?? planState({ branch, task: '', roadmap: '', shared: false }, optionsOf(p, o, planningModel(p))), 'compare', decisionsOf(plan), bodyOf(plan));
  ui.log(changed ? `${changed.length} file(s) changed since the plan was written, so it is compared with the code first.` : 'The commit of the plan is not in this repo, so the plan is compared with the code first.');
  return withPlanDeps(p, state, o, ui, (d) => comparePlan(state, changed, d, p.cfg.skills), path);
}

// The branch is merged when the main one has the question together with its code.
async function isMerged(p: Project, e: OpenQuestion): Promise<boolean> {
  for (const ref of [`origin/${p.cfg.mainBranch}`, p.cfg.mainBranch]) {
    const text = await git(p.root, 'show', `${ref}:${QUESTIONS_FILE}`).catch(() => '');
    if (parseQuestions(text).some((x) => x.id === e.id && x.question === e.question && x.files)) return true;
  }
  return false;
}

// What the agents of a debate read about an answer that came after the question was postponed.
export const finalAnswer = (e: OpenQuestion) =>
  e.blocks ? e.answer : `${e.answer}. This is final and replaces what held under ${e.id} (${e.now}): change everything that rests on it and remove every comment that names ${e.id}.`;

export const answerQuestion = (p: Project, id: string, o: RunOptions, ui: Ui): Promise<Outcome> =>
  outcome(async () => {
    const { root } = p;
    const e = openQuestions(root).find((x) => x.id === id);
    if (!e) return { code: 1, text: `${id} is not in ${QUESTIONS_FILE} any more.` };
    const debatePath = join(branchDir(root, p.cfg, e.branch), 'state.json');
    const debate = await readState(debatePath);
    // A stopped debate cannot go on; the next one starts from the plan again.
    const stage = (await isMerged(p, e)) ? 'merged' : debate?.phase === 'stopped' || (!debate && !e.files) ? 'planned' : 'built';
    if (stage === 'built' && p.branch !== e.branch) return { code: 1, text: `${id} belongs to the branch ${e.branch}, which is not merged yet. Switch to it first:\n  git switch ${e.branch}` };
    if (stage === 'built' && !debate) return { code: 1, text: `The debate of ${e.branch} is not on this computer (${debatePath}), so its code cannot follow the answer from here.` };

    const path = join(root, planPath(e.branch));
    const text = read(path);
    const state = planState({ branch: e.branch, task: '', roadmap: '', shared: false }, optionsOf(p, o, planningModel(p)));
    Object.assign(state, { plan: text && bodyOf(text) });
    Object.assign(state.planning!, { job: 'late', kept: decisionsOf(text) });
    return withPlanDeps(p, state, o, ui, async (d): Promise<Outcome> => {
      let { answer } = e;
      if (!answer) answer = await lateAnswer(state, e, d, p.cfg.skills);
      else if ((await d.ask(`${id} ${e.question}\nFor now: ${e.now}\nYour answer in the file: ${answer}`, { y: 'apply it', n: 'not now' })) !== 'y') return { code: 0, text: 'Nothing changed.' };
      if (e.blocks) {
        changeQuestion(root, id, { answer });
        return { code: 0, text: `Saved. Now choose "${planWaits(e) ? `Continue the plan ${e.branch}` : 'Resume the debate'}" on the first screen.` };
      }

      const late = await applyLate(state, e, answer, stage, d, p.cfg.skills);
      // The planner can ask more because of this answer; those answers are decisions too, and one of them can be postponed.
      const more = state.answers.filter((a) => a.question !== e.question);
      const whole = [answer, ...more.map((a) => `${a.question} ${a.answer}`)].join('; ');
      const resolved = (now: string, said = answer) => now && write(path, resolveDecision(now, id, e.question, said));
      if (!late) {
        resolved(text);
        const left = removeMarks(root, id);
        closeQuestion(root, id);
        return { code: 0, text: `${id} is closed: the answer is what already holds.${left.length ? `\nRemove its comment by hand, because it shares a line with code: ${left.join(', ')}` : ''}` };
      }
      d.writeRules({ rules: late.rules, records: [] });
      if (stage === 'merged') {
        write(join(root, p.cfg.docs.roadmap), addBranch(readRoadmap(root, p.cfg), e.branch, late.branch, late.content));
        resolved(text, `${answer} (applied by the branch ${late.branch})`);
        changeQuestion(root, id, { answer: whole, branch: late.branch });
        for (const a of more) if (a.postponed) changeQuestion(root, a.postponed, { branch: late.branch });
        return { code: 0, text: `${e.branch} is already merged, so ${late.branch} is now in ${p.cfg.docs.roadmap}. Choose "New plan" for it; ${id} closes when its debate is done.` };
      }
      if (text) resolved(planFile(e.branch, plannedOn(text) ?? (await d.commit()), late.plan, [...decisionsOf(text), ...answerLines(more, openQuestions(root))]));
      if (stage === 'planned' && !markedFiles(root, id).length) {
        closeQuestion(root, id);
        return { code: 0, text: `${id} is closed and the plan of ${e.branch} follows your answer.` };
      }
      changeQuestion(root, id, { answer: whole });
      if (stage === 'planned' || !debate) return { code: 0, text: `The plan of ${e.branch} follows your answer. ${id} closes when the next debate has changed the code.` };
      debate.plan = read(path) || debate.plan;
      if (debate.phase !== 'done') {
        debate.answers.push({ phase: debate.phase, round: debate.round, agent: 'planner', question: e.question, answer: finalAnswer({ ...e, answer: whole }) });
        writeState(debatePath, debate);
        return { code: 0, text: `The debate of ${e.branch} is not finished, so its agents get your answer when you resume it. ${id} closes at its end.` };
      }
      startLate(debate, { id, question: e.question, now: e.now, answer: whole, code: late.code, sensitive: !!e.sensitive });
      const result = await run(p, debate, o, ui);
      return result.code || !openQuestions(root).some((x) => x.id === id) ? result : { ...result, text: `${result.text}\n\n${id} stays open, because its comment is still in ${markedFiles(root, id).join(', ')}.` };
    });
  }, 'Nothing changed.');
