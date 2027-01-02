// What the first screen starts for a project from zero, and for the answer to a question its documents left open.
import { execFile } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkBranch } from '../checks/commits.mjs';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { context, startLate } from '../debate/loop.ts';
import { run } from '../debate/main.ts';
import { branchDir, git, projectOf, projectStatePath, readRoadmap, readState, roadmapOf, stepStatePath, withDeps, works, writeState } from '../debate/project.ts';
import type { FullUi, Outcome, Project, RunOptions } from '../debate/project.ts';
import { Stop } from '../debate/types.ts';
import type { State } from '../debate/types.ts';
import { ignoreDebate, mergeConfig } from '../init/init.mjs';
import { applyDocuments, docsPatch, documentsOf, documentsText, finalTexts, ideaProblem, openProblem, orphans, pageHtml } from './documents.ts';
import { isShort, resolveDecision } from './file.ts';
import { bringBack, ideaState, pickBack, planIdea } from './idea.ts';
import { lateAnswer } from './planning.ts';
import { STEPS, applyAnswer, changeState, planProject, projectIntro, projectState } from './project.ts';
import type { ProjectChoice, ProjectDeps, Step } from './project.ts';
import { PLANS_DIR, PROJECT, QUESTIONS_FILE, changeQuestion, closeQuestion, markedFiles, openQuestions, planPath, removeMarks, sameAsNow } from './questions.ts';
import { addBranch, goOver, goesOver, notNow } from './roadmap.ts';
import type { Later } from './roadmap.ts';
import { writeAll } from './rules.ts';
import { askLanguages, heldBy, newPlan, optionsOf, outcome, planningModel } from './run.ts';
import { markOriginHead, setupDeps } from './setup.ts';
import { copyInput, hasCode, pathOf, survey } from './sources.ts';

const OPEN: Partial<Record<NodeJS.Platform, [string, ...string[]]>> = { darwin: ['open'], win32: ['cmd', '/c', 'start', ''] };

const openFile = (path: string) =>
  new Promise<boolean>((done) => {
    const [command, ...args] = OPEN[process.platform] ?? ['xdg-open'];
    execFile(command, [...args, path], (e) => done(!e));
  });

const COMMIT = 'docs(project): describe the product and its roadmap';

// Runs a job on the documents with the project's files behind it.
export async function withProjectDeps<T>(p: Project, state: State, o: RunOptions, ui: FullUi, save: (s: State) => void, work: (d: ProjectDeps) => Promise<T>): Promise<T> {
  const { root } = p;
  const generated = p.cfg.debate.diffExclude;
  const code = await hasCode(root, generated);
  const open = () => openQuestions(root);
  const documents = () => documentsOf(p);
  const instructions = readFileSync(join(o.pluginRoot, 'skills/start/references/documents.md'), 'utf8');
  const w = state.planning!.documents!;
  return withDeps(p, state, o, ui, save, (deps) =>
    work({
      ...deps,
      write: ui.write,
      pick: ui.pick,
      code,
      open,
      documents,
      intro: projectIntro(instructions, { code, documents, open }),
      locate(typed) {
        const path = pathOf(typed, root);
        const s = statSync(path, { throwIfNoEntry: false });
        return { path, kind: s?.isDirectory() ? 'folder' : s?.isFile() ? 'file' : 'missing' };
      },
      survey: (folder) => survey(folder, generated),
      copyInput: (path) => copyInput(root, path),
      check(step, out, closing) {
        try {
          const files = applyDocuments(p, step, out, w);
          return openProblem(p, step, out, files, open(), closing) ?? (step === 'idea' ? ideaProblem(p, out, files, w, open(), (id) => markedFiles(root, id).length > 0) : null);
        } catch (e) {
          return (e as Error).message;
        }
      },
      show(step, out) {
        const files = applyDocuments(p, step, out, w);
        const left = step === 'idea' ? orphans(p, files) : [];
        return [
          documentsText(root, files),
          ...(out.code?.length ? [`# The code of ${w.unmerged}\n\nAfter you accept, a short debate changes:\n${out.code.map((x) => `- ${x}`).join('\n')}`] : []),
          ...(out.closes?.length ? [`# Open questions\n\nThe change settles ${out.closes.join(', ')}.`] : []),
          ...(left.length ? [`# Plans without a branch\n\nTheir branch leaves the roadmap. Delete them yourself: ${left.join(', ')}`] : []),
        ].join('\n\n');
      },
      apply(step, out) {
        const files = finalTexts(applyDocuments(p, step, out, w));
        writeAll(root, files);
        for (const { id, branches } of out.needs) changeQuestion(root, id, { needs: branches });
        for (const id of out.closes ?? []) closeQuestion(root, id);
        const docs = docsPatch(p, files);
        if (Object.keys(docs).length) {
          mergeConfig(root, { docs });
          p.cfg = loadConfig(root);
          // The agents get the new files from the next session on.
          state.project = projectOf(p, o.pluginRoot);
        }
        return [...files.keys()];
      },
      async openPage(page) {
        // Next to the debates and out of git; the accepted page goes into docs/.
        const path = join(root, p.cfg.debate.dir, 'design.html');
        mkdirSync(join(root, p.cfg.debate.dir), { recursive: true });
        writeFileSync(path, pageHtml(page, w.design === 'clickable'));
        if ((await ui.ask(`The page is ready: ${path}`, { y: 'open it in the browser', n: 'no, I open it myself' })) === 'y' && !(await openFile(path))) ui.log(`The browser did not open. The page is ${path}`);
      },
      mvp(on) {
        if (on === p.cfg.mvp) return;
        mergeConfig(root, { mvp: on });
        p.cfg = loadConfig(root);
      },
      async commit(paths) {
        if (await works(root, 'rev-parse', '--verify', '--quiet', 'HEAD')) return;
        const files = [...new Set([...paths, CONFIG_FILE, '.gitignore', QUESTIONS_FILE])].filter((f) => existsSync(join(root, f)));
        const a = await ui.ask(`This repo has no commit yet, and a branch plan needs one. Commit the ${files.length} files devloop wrote? Nothing else is added and nothing is pushed.\n\n${files.map((f) => `- ${f}`).join('\n')}`, { y: 'yes, commit them', n: 'no, I do it myself' });
        if (a !== 'y') return;
        try {
          await git(root, 'add', '--', ...files);
          await git(root, 'commit', '--quiet', '-m', COMMIT, '--', ...files);
        } catch (e) {
          throw new Stop(`git did not make the commit: ${((e as { stderr?: string }).stderr || (e as Error).message).trim()}`);
        }
      },
      setup: setupDeps(p, o.pluginRoot, code, ui),
      built: () => roadmapOf(p).flatMap((x) => x.branches).filter((b) => existsSync(join(branchDir(root, p.cfg, b), 'state.json'))),
      debateProblem: (b) => (p.branch !== b ? `${b} is not merged, so its code changes on that branch. Switch to it first: git switch ${b}` : existsSync(join(branchDir(root, p.cfg, b), 'state.json')) ? null : `The debate of ${b} is not on this computer, so its code cannot follow from here`),
    }),
  );
}

const SAVED = 'Everything so far is saved. To go on, choose "Continue the project" on the first screen.';

// The repo comes before anything is saved, so that the idea stays out of git from the first word.
async function prepare(p: Project, ui: FullUi): Promise<boolean> {
  if (!p.git) {
    if ((await ui.ask(`${p.root} is not a git repo yet. Make one here?`, { y: `yes, with the main branch ${p.cfg.mainBranch}`, n: 'no' })) !== 'y') return false;
    await git(p.root, 'init', '--quiet', '-b', p.cfg.mainBranch);
    p.git = true;
  }
  ignoreDebate(p.root, p.cfg.debate.dir);
  await askLanguages(p, ui);
  return true;
}

// Without a choice the saved project goes on.
export const startProject = (p: Project, choice: ProjectChoice | null, o: RunOptions, ui: FullUi): Promise<Outcome> =>
  outcome(async () => {
    if (!(await prepare(p, ui))) return { code: 0, text: 'A project needs a git repo. Nothing changed.' };
    const path = projectStatePath(p);
    const saved = await readState(path);
    if (choice && saved?.phase === 'planning' && (await ui.ask('This project is not finished yet. Start over? What you told devloop so far and your answers are deleted; the documents already written stay, and every new one is shown as its difference.', { n: 'no, keep it', y: 'yes, start over' })) !== 'y') return { code: 0, text: 'Nothing changed. To go on, choose "Continue the project" on the first screen.' };
    const state = (choice ? undefined : saved) ?? projectState(choice ?? { small: 'mark', similar: p.cfg.plan.similar }, optionsOf(p, o, choice ? { model: choice.model, effort: choice.effort } : planningModel(p)));
    await withProjectDeps(p, state, o, ui, (s) => writeState(path, s), (d) => planProject(state, p.root, p.cfg, d));
    const committed = await works(p.root, 'rev-parse', '--verify', '--quiet', 'HEAD');
    if (p.cfg.verify) await markOriginHead(p, ui);
    const phases = roadmapOf(p);
    const open = openQuestions(p.root).filter((e) => e.branch === PROJECT);
    const first = phases[0]?.branches[0];
    const held = first ? heldBy(open, first) : [];
    if (committed && first && !held.length && !existsSync(join(p.root, planPath(first))) && (await ui.ask(`The documents are ready. Plan the first branch now? It is ${first}.`, { y: 'yes', n: 'no, later with "New plan"' })) === 'y') {
      return newPlan({ ...p, roadmap: phases, open }, { phase: phases[0], branches: [first], agent: state.agents.planner! }, o, ui);
    }
    return {
      code: 0,
      text: [
        `The documents are ready. The roadmap has ${phases.flatMap((x) => x.branches).length} branches in ${phases.length} phases, the first one is ${first ?? 'missing'}${held.length ? `, and it waits for your answer to ${held.map((e) => e.id).join(', ')}` : ''}.`,
        ...documentsOf(p).map((f) => `  ${f}`),
        ...(open.length ? ['', `Open: ${open.map((e) => `${e.id} ${e.question}${e.needs?.length ? ` (needed by ${e.needs.join(', ')})` : ''}`).join('; ')}`] : []),
        '',
        ...(committed ? [] : [`Commit them before the first branch plan:\n  git add -A && git commit -m '${COMMIT}'`]),
        ...(p.cfg.verify ? [] : [`${CONFIG_FILE} has no verify command yet; choose "Setup" on the first screen before the first debate.`]),
        'Next: "New plan" on the first screen.',
      ].join('\n'),
    };
  }, SAVED);

export const answerInDocuments = (p: Project, id: string, o: RunOptions, ui: FullUi): Promise<Outcome> =>
  outcome(async () => {
    const { root, cfg } = p;
    const e = openQuestions(root).find((x) => x.id === id);
    if (!e) return { code: 1, text: `${id} is not in ${QUESTIONS_FILE} any more.` };
    if (p.documents === 'started') return { code: 1, text: 'The documents of this project are not finished yet. Continue the project first; the question can then be answered here.' };
    const built = markedFiles(root, id);
    const elsewhere = built.length ? [] : (e.needs ?? []).filter((b) => b !== p.branch && existsSync(join(root, cfg.debate.dir, b, 'state.json')));
    if (elsewhere.length && (await ui.ask(`${elsewhere.join(', ')} was built while ${id} was open, and no file here has its comment. If that branch is not merged, its code would not follow the answer.`, { n: 'stop, I merge it or switch to it first', y: 'go on, its code does not rest on this' })) !== 'y') return { code: 0, text: 'Nothing changed.' };

    const state = changeState(optionsOf(p, o, planningModel(p)));
    // Not saved: an answer to an open question is not continued, it is given again.
    return withProjectDeps(p, state, o, ui, () => {}, async (d): Promise<Outcome> => {
      let { answer } = e;
      if (!answer) answer = await lateAnswer(state, e, d, cfg.skills);
      else if ((await d.ask(`${id} ${e.question}\nFor now: ${e.now}\nYour answer in the file: ${answer}`, { y: 'apply it', n: 'not now' })) !== 'y') return { code: 0, text: 'Nothing changed.' };
      const out = await applyAnswer(state, e, answer, built, d, (name) => checkBranch(name, cfg.git) ?? (name.includes('/') ? null : 'a branch name needs a slash'), cfg.skills);
      for (const b of e.needs ?? []) {
        const path = join(root, planPath(b));
        if (existsSync(path)) writeFileSync(path, resolveDecision(readFileSync(path, 'utf8'), id, e.question, answer));
      }
      const left = built.length && sameAsNow(e, answer) ? removeMarks(root, id) : [];
      if (built.length && !sameAsNow(e, answer)) {
        writeFileSync(join(root, cfg.docs.roadmap), addBranch(readRoadmap(root, cfg), e.needs?.at(-1) ?? '', out.branch, out.content));
        // It closes like the answer to any built branch: when the debate of the new one has removed the comments.
        changeQuestion(root, id, { answer, branch: out.branch, needs: undefined, blocks: false });
        return { code: 0, text: `The documents follow your answer, and ${out.branch} is now in ${cfg.docs.roadmap}. Choose "New plan" for it; ${id} closes when its debate is done.` };
      }
      closeQuestion(root, id);
      return { code: 0, text: `${id} is closed and the documents follow your answer.${left.length ? `\nRemove its comment by hand, because it shares a line with code: ${left.join(', ')}` : ''}` };
    });
  }, 'Nothing changed.');

// One step after the documents on its own, also in a project that did not start with devloop.
export const projectStep = (p: Project, step: Step, o: RunOptions, ui: FullUi): Promise<Outcome> =>
  outcome(async () => {
    await askLanguages(p, ui);
    const path = stepStatePath(p, step);
    const saved = await readState(path);
    const state = saved?.phase === 'planning' ? saved : changeState(optionsOf(p, o, planningModel(p)));
    Object.assign(state.planning!, { job: 'step', task: STEPS[step].title });
    const w = state.planning!.documents!;
    await withProjectDeps(p, state, o, ui, (s) => writeState(path, s), async (d) => {
      await STEPS[step].run(context(state, [], d, p.cfg.skills), d);
      state.phase = 'done';
      await d.save(state);
    });
    if (step === 'setup') await markOriginHead(p, ui);
    return { code: 0, text: [w.written.length ? 'Written, and not committed:' : 'Nothing was written.', ...w.written.map((f) => `  ${f}`)].join('\n') };
  }, `What you accepted is saved. To go on, choose "${STEPS[step].title}" on the first screen again.`);

// Without a saved change a new one starts.
export const changeIdea = (p: Project, o: RunOptions, ui: FullUi, back?: Later[]): Promise<Outcome> =>
  outcome(async () => {
    const { root, cfg } = p;
    const path = stepStatePath(p, 'idea');
    const saved = await readState(path);
    const state = saved?.phase === 'planning' ? saved : ideaState(optionsOf(p, o, planningModel(p)));
    if (back) bringBack(state, back);
    const before = roadmapOf(p).flatMap((x) => x.branches);
    await withProjectDeps(p, state, o, ui, (s) => writeState(path, s), (d) => planIdea(state, p, d));
    const w = state.planning!.documents!;
    const added = roadmapOf(p).flatMap((x) => x.branches).filter((b) => !before.includes(b));
    const text = ['The documents follow the change. Written, and not committed:', ...w.written.map((f) => `  ${f}`), ...(added.length ? ['', `New in ${cfg.docs.roadmap}: ${added.join(', ')}. Choose "New plan" for them.`] : [])].join('\n');
    if (!w.unmerged) return { code: 0, text };

    const debatePath = join(branchDir(root, cfg, w.unmerged), 'state.json');
    const debate = (await readState(debatePath))!;
    const plan = join(root, planPath(w.unmerged));
    if (existsSync(plan)) debate.plan = readFileSync(plan, 'utf8');
    const decided = `${w.idea}\n\n${w.affected}`;
    if (debate.phase === 'stopped') return { code: 0, text: `${text}\n\nThe debate of ${w.unmerged} was stopped, so its next one starts from the changed plan.` };
    if (debate.phase !== 'done') {
      debate.answers.push({ phase: debate.phase, round: debate.round, agent: 'planner', question: 'The owner changed the idea behind this branch.', answer: `${decided}\n\nChange in the code:\n${w.code!.map((x) => `- ${x}`).join('\n')}` });
      writeState(debatePath, debate);
      return { code: 0, text: `${text}\n\nThe debate of ${w.unmerged} is not finished, so its agents get the change when you resume it.` };
    }
    startLate(debate, { id: '', question: '', now: '', answer: decided, code: w.code!, sensitive: !!w.sensitive });
    // The change itself is finished now, so from here on only the debate remembers what is left to do.
    writeState(debatePath, debate);
    const result = await run(p, debate, o, ui);
    return { ...result, text: `${text}\n\n${result.text}` };
  }, 'Everything so far is saved. To go on, choose "Continue the change" on the first screen.');

// Merged branches that had the short debate, and no branch of the roadmap goes over them yet. The line is in their plans, so another computer knows it too.
export function shortBranches({ root, cfg, branch }: Pick<Project, 'root' | 'cfg' | 'branch'>): string[] {
  const roadmap = readRoadmap(root, cfg);
  const planned = roadmap.split('\n').flatMap((l) => goesOver(roadmap, /^- `([^`]+)`/.exec(l)?.[1] ?? ''));
  return globSync(`${PLANS_DIR}/**/*.md`, { cwd: root }).map((f) => f.replaceAll('\\', '/')).filter((f) => isShort(readFileSync(join(root, f), 'utf8'))).map((f) => f.slice(PLANS_DIR.length + 1, -3)).filter((b) => b !== branch && !planned.includes(b)).sort();
}

const REVIEW_BRANCH = 'chore/review-mvp-code';

// The first version is done: what comes back, a full debate over its code, and how the next debates run.
export const continueMvp = (p: Project, o: RunOptions, ui: FullUi): Promise<Outcome> =>
  outcome(async () => {
    const { root, cfg } = p;
    if (p.changing) return { code: 1, text: 'A change of the idea is not finished yet. Choose "Continue the change" first.' };
    const waiting = notNow(readRoadmap(root, cfg));
    const back = waiting.length ? await pickBack(ui, waiting) : [];
    if (!back) return { code: 0, text: 'Nothing changed.' };
    const text: string[] = [];
    const short = shortBranches(p);
    if (short.length && (await ui.ask(`These branches had the short debate: ${short.join(', ')}. Put a branch into the roadmap that goes over their code, with its own plan and the full debate? Its reviewers see what that branch changes, so its plan decides how deep the look goes.`, { y: 'yes, add the branch', n: 'no' })) === 'y') {
      const roadmap = readRoadmap(root, cfg);
      const known = roadmapOf(p).flatMap((x) => x.branches);
      let n = 1;
      const name = () => (n > 1 ? `${REVIEW_BRANCH}-${n}` : REVIEW_BRANCH);
      while (known.includes(name())) n++;
      let branch = name();
      for (let problem; (problem = checkBranch(branch, cfg.git) ?? (known.includes(branch) ? 'it is in the roadmap already' : null)); ) {
        const typed = await ui.answer('devloop', { question: `"${branch}" cannot be the name of the branch: ${problem}. What is its name?`, options: [] }, 1, 1);
        if (typeof typed !== 'string') return { code: 0, text: 'Nothing changed.' };
        branch = typed.trim();
      }
      writeFileSync(join(root, cfg.docs.roadmap), addBranch(roadmap, '', branch, goOver(short)));
      text.push(`New in ${cfg.docs.roadmap}: ${branch}. Choose "New plan" for it.`);
    }
    if (cfg.mvp && (await ui.ask('How do the next debates run?', { f: 'full: with the architecture reviewer, the judge, /code-review and /security-review', s: 'short, as until now' })) === 'f') {
      mergeConfig(root, { mvp: false });
      text.push(`The next debates are full (${CONFIG_FILE}).`);
    }
    if (!back.length) return { code: 0, text: text.join('\n') || 'Nothing changed.' };
    const now = { ...p, cfg: loadConfig(root) };
    const result = await changeIdea({ ...now, roadmap: roadmapOf(now) }, o, ui, back);
    return { ...result, text: [...text, result.text].join('\n\n') };
  }, 'What you accepted is saved.');
