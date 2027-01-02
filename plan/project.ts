// A project from zero: from what the owner tells to accepted documents and a roadmap. It runs on the same state, sessions, limits and questions as a branch plan, and the agents only read.
import * as P from '../debate/prompts.ts';
import { changeSchema, designSchema, documentsSchema, factsSchema, questionsSchema, termsSchema, understoodSchema, withLater } from '../debate/schemas.ts';
import { call, consult, context, sessionKey } from '../debate/loop.ts';
import type { Ctx } from '../debate/loop.ts';
import type { FullUi, Project } from '../debate/project.ts';
import type { SkillsConfig } from '../debate/skills.ts';
import { Stop } from '../debate/types.ts';
import type { AgentConfig, DocumentsWork, Question, State } from '../debate/types.ts';
import type { Documents, DocStep, Page } from './documents.ts';
import { accept, once, planState, planner } from './planning.ts';
import type { PlannerDeps } from './planning.ts';
import { sameAsNow } from './questions.ts';
import { NOT_NOW } from './roadmap.ts';
import type { OpenQuestion } from './questions.ts';
import { thousands } from './sources.ts';
import type { Part } from './sources.ts';
import { setUp, writeSkills } from './setup.ts';
import type { SetupDeps } from './setup.ts';

// The project's files; tests use real folders with scripted agents.
export type ProjectDeps = PlannerDeps & Pick<FullUi, 'write' | 'pick'> & {
  // Whether there is code in the project already.
  code: boolean;
  documents(): string[];
  // The absolute path of what the owner typed, and what it is.
  locate(typed: string): { path: string; kind: 'file' | 'folder' | 'missing' };
  survey(folder: string): Promise<Part[]>;
  copyInput(path: string): string;
  // Why the documents cannot be used, or null; `closing` are the questions whose answers they apply.
  check(step: DocStep, out: Documents, closing?: string[]): string | null;
  show(step: DocStep, out: Documents): string;
  // Returns the paths it wrote.
  apply(step: DocStep, out: Documents): string[];
  openPage(page: Page): Promise<void>;
  // The owner's answer whether this is a first version, for the config.
  mvp(on: boolean): void;
  // The first commit of an empty repo, after a yes; does nothing in a repo that has one.
  commit(paths: string[]): Promise<void>;
  setup: SetupDeps;
  // Branches whose debate ran on this computer, and why the short debate of one cannot start here, or null.
  built(): string[];
  debateProblem(branch: string): string | null;
};

export type ProjectChoice = Pick<DocumentsWork, 'small' | 'similar'> & AgentConfig;

export function projectState(x: Pick<DocumentsWork, 'small' | 'similar'>, o: Parameters<typeof planState>[1]): State {
  const state = planState({ branch: '', task: '', roadmap: '', shared: false }, o);
  Object.assign(state.planning!, { job: 'project', documents: { idea: '', sources: [], small: x.small, similar: x.similar, understood: '', facts: '', written: [] } satisfies DocumentsWork });
  return state;
}

// A correction outside that run: the answer to an open question of the documents.
export function changeState(o: Parameters<typeof planState>[1]): State {
  const state = projectState({ small: 'mark', similar: false }, o);
  state.planning!.job = 'change';
  return state;
}

export const projectIntro = (instructions: string, d: Pick<ProjectDeps, 'code' | 'documents' | 'open'>) => (s: State) => {
  const w = s.planning!.documents!;
  return P.join(P.documentsInstructions(instructions), P.projectBlock(s.project), P.smallBlock(w.small), P.codeBlock(d.code), P.ideaBlock(w.idea), P.sourcesBlock(w.sources), P.understoodBlock(w.understood), P.mvpBlock(w), P.backBlock(w.back), P.documentsBlock(d.documents()), P.openBlock(d.open()));
};

// A finished step ends its sessions: the next one starts with the accepted documents and every answer, so the context stays small.
export const stage = (c: Ctx, name: string, run: () => Promise<void>) =>
  once(c, name, async () => {
    await run();
    c.state.round++;
    c.state.planning!.from = c.state.answers.length;
  });

const SHOWN = 6;
const short = (xs: string[]) => [...xs.slice(0, SHOWN), ...(xs.length > SHOWN ? [`${xs.length - SHOWN} more`] : [])].join(', ');
const enough = (w: DocumentsWork) => !!w.idea || w.sources.length > 0;
const given = (w: DocumentsWork) =>
  [...(w.idea ? [`your text, ${w.idea.length} characters`] : []), ...w.sources.map((s) => (s.parts ? `${s.path} (${short(s.parts)})` : s.path))].map((x) => `\n- ${x}`).join('');

async function addFolder(w: DocumentsWork, d: ProjectDeps, path: string) {
  const parts = await d.survey(path);
  if (!parts.length) return d.log(`There are no text files in ${path}.`);
  const sum = (chosen: number[]) => `chosen: ${thousands(chosen.reduce((n, i) => n + parts[i].tokens, 0))} tokens`;
  const chosen = await d.pick(`What to read in ${path}`, 'devloop only reads. Generated files, installed packages, images and secrets are already left out, and the tokens are an estimate from the size.', parts.map((x) => ({ label: x.glob, detail: `${x.files === 1 ? '1 file' : `${x.files} files`}, ${thousands(x.tokens)} tokens`, on: false })), sum);
  if (chosen === null) throw new Stop('you stopped at the choice of folders');
  w.sources = [...w.sources.filter((s) => s.path !== path), ...(chosen.length ? [{ path, parts: chosen.flatMap((i) => parts[i].paths) }] : [])];
}

// Everything the owner has, in any order, until they say that it is all.
export async function tell(c: Ctx, d: ProjectDeps, root: string, first: string, hint: string) {
  const w = c.state.planning!.documents!;
  // A change starts from documents that already describe the code.
  if (d.code && c.state.planning!.job === 'project' && !w.sources.some((s) => s.path === root)) {
    d.log('This folder already has code, so it is read first.');
    await addFolder(w, d, root);
    await d.save(c.state);
  }
  for (;;) {
    const a = await d.ask(enough(w) ? `So far:${given(w)}\n\nWhat else?` : first, {
      w: 'write or paste text',
      f: 'add a file or a folder: notes, a PDF, a screenshot, an old project',
      ...(enough(w) && { n: 'that is all, go on' }),
      s: 'stop',
    });
    if (a === 's') throw new Stop('you stopped before the idea was complete');
    if (a === 'n') return;
    if (a === 'w') {
      const text = await d.write('Your idea', hint);
      if (text) w.idea = [w.idea, text].filter(Boolean).join('\n\n');
    } else {
      const typed = await d.answer('devloop', { question: 'The path of the file or folder. You can also drag it into this window.', options: [] }, 1, 1);
      if (typeof typed !== 'string') throw new Stop('you stopped before the idea was complete');
      const { path, kind } = d.locate(typed);
      if (kind === 'missing') d.log(`${path} does not exist.`);
      else if (kind === 'folder') await addFolder(w, d, path);
      else if (!w.sources.some((s) => s.path === path)) {
        const keep = await d.ask(`Copy ${path} into the project? In git everyone with access to the repo can read it.`, { n: 'no, read it where it is', y: 'yes, copy it into docs/input' });
        const copy = keep === 'y' ? d.copyInput(path) : '';
        if (copy) w.written.push(copy);
        w.sources.push({ path: copy || path });
      }
    }
    await d.save(c.state);
  }
}

type Terms = { terms: string[]; questions: Question[] };
// The planner knows the idea and has no internet; the researcher is on the internet and gets only the words the owner confirmed.
async function lookUp(c: Ctx, d: ProjectDeps, kind: 'technologies' | 'similar products') {
  const w = c.state.planning!.documents!;
  // Kept in the state while the owner reads the list, so a stop does not pay for it twice.
  w.terms ??= (await planner<Terms>(c, d, P.terms(kind), termsSchema, () => null)).terms;
  await d.save(c.state);
  const { terms } = w;
  const chosen = terms.length ? await d.pick(`Look up ${kind} on the internet?`, 'Only the lines you leave on are sent out, to an agent that knows nothing else about your project. With none on, nothing is looked up.', terms.map((label) => ({ label, on: true }))) : [];
  if (chosen === null) throw new Stop(`you stopped at the search for ${kind}`);
  w.terms = undefined;
  if (!chosen.length) return;
  const { output } = await call<{ facts: { term: string; text: string; sources: string[] }[] }>(c, 'researcher', sessionKey(c.state, 'researcher'), P.lookUp(kind, chosen.map((i) => terms[i])), factsSchema);
  w.facts = output.facts.map((f) => `### ${f.term}\n\n${f.text}\n\nSources: ${f.sources.join(', ') || 'none'}`).join('\n\n');
}

const TITLES: Record<DocStep, string> = {
  business: 'The logic of the product', rules: 'The rules, by area', architecture: 'The architecture', design: 'The design', protections: 'Protections and privacy', roadmap: 'The roadmap', corrections: 'What docs-critic found, corrected', change: 'What changes in the documents', start: 'CLAUDE.md and README.md', skills: 'The skills after the real code', idea: 'The edits of the change',
};
type Simple = Exclude<DocStep, 'change' | 'start' | 'skills' | 'idea'>;
const TASKS: Record<Simple, string> = { business: P.BUSINESS, rules: P.RULES, architecture: P.ARCHITECTURE, design: P.DESIGN, protections: P.PROTECTIONS, roadmap: P.ROADMAP, corrections: P.CORRECTIONS };

// The planner's answer, accepted by the owner. It stays in the state while they read it, so a stop does not pay for it twice; whoever applies it clears `draft`.
export async function reading<T extends { questions: Question[] }>(c: Ctx, d: PlannerDeps, x: { step: string; title: string; task: string; schema: object; check(out: T): string | null; show(out: T): string | Promise<string>; skip?(out: T): boolean; choose?(out: T): Promise<T> }): Promise<T | null> {
  const w = c.state.planning!.documents!;
  const keep = async (out: T) => {
    w.draft = { ...(w.draft?.step === x.step && w.draft), step: x.step, out };
    await d.save(c.state);
  };
  if (w.draft?.step !== x.step) await keep(await planner<T>(c, d, x.task, x.schema, x.check));
  if (x.choose && !w.draft!.chosen) {
    await keep(await x.choose(w.draft!.out as T));
    w.draft!.chosen = true;
    await d.save(c.state);
  }
  const first = w.draft!.out as T;
  if (x.skip?.(first)) return null;
  return (await accept<T>(c, d, x.title, first, x.schema, x.check, async (out) => (await keep(out), x.show(out)))).out;
}

// What can wait, one line each, before the owner reads the document. What they turn off goes back into it.
async function postpone<T extends Documents>(c: Ctx, d: ProjectDeps, step: DocStep, out: T, schema: object, check: (out: T) => string | null): Promise<T> {
  const items = out.later ?? [];
  if (!items.length) return out;
  const on = await d.pick(`${TITLES[step]}: what can wait?`, 'This is a first version, so these are proposed for later. What stays on waits, with its reason in the roadmap. What you turn off stays in the product.', items.map((x) => ({ label: x.what, detail: `${x.why} Back when: ${x.back}`, on: true })));
  if (on === null) throw new Stop('you stopped at the list of what can wait');
  const kept = items.filter((_, i) => !on.includes(i)).map((x) => x.what);
  if (!kept.length) return out;
  return planner<T>(c, d, P.stays(kept), schema, (x) => {
    const again = (x.later ?? []).filter((l) => kept.includes(l.what)).map((l) => l.what);
    return again.length ? `The owner keeps ${again.join(', ')} in the product, so it is not in \`later\`.` : check(x);
  });
}

export const addWritten = (w: DocumentsWork, paths: string[]) => void (w.written = [...new Set([...w.written, ...paths])]);

// One step from the task to accepted files; null when there was nothing to change.
export async function write<T extends Documents = Documents>(c: Ctx, d: ProjectDeps, step: DocStep, task: string, schema: object, closing?: string[]): Promise<T | null> {
  const w = c.state.planning!.documents!;
  const check = (x: T) => d.check(step, x, closing ?? x.closes);
  const out = await reading<T>(c, d, {
    step, task, schema, title: TITLES[step], check,
    choose: (x) => postpone(c, d, step, x, schema, check),
    async show(x) {
      if (x.page) await d.openPage(x.page);
      // The roadmap shows its own section with all of them.
      return [d.show(step, x), ...(step !== 'roadmap' && x.later?.length ? [`${NOT_NOW.replace('## ', '# ')}\n\n${x.later.map((l) => `- ${l.what}: ${l.why} Back when: ${l.back}`).join('\n')}`] : [])].join('\n\n');
    },
    skip: (x) => step !== 'change' && step !== 'idea' && ![x.files, x.changes, x.records].some((l) => l.length),
  });
  if (out) {
    addWritten(w, d.apply(step, out));
    if (out.later?.length) w.later = [...(w.later ?? []), ...out.later];
  }
  w.draft = undefined;
  return out;
}

// docs-critic reads everything with fresh eyes, and again only when its questions changed something.
export async function lastLook(c: Ctx, d: ProjectDeps, reads: number, about = ''): Promise<void> {
  const { state } = c;
  const p = state.planning!;
  const w = p.documents!;
  for (let n = 1; n <= reads && !w.settled; n++) {
    if (p.done.includes(`corrections-${n}`)) continue;
    await once(c, `docs-critic-${n}`, async () => void (await consult(c, 'docs-critic', P.join(P.DOCS_CRITIC, P.projectBlock(state.project), P.ideaBlock(w.idea), about, P.mvpBlock(w), P.documentsBlock(d.documents()), P.openBlock(d.open())), questionsSchema)));
    const answers = state.answers.slice(p.from);
    if (!answers.length) break;
    await stage(c, `corrections-${n}`, async () => {
      w.settled = !(await write(c, d, 'corrections', P.join(TASKS.corrections, P.foundBlock(answers)), documentsSchema));
    });
  }
  // For the line of steps on the screen: only now is the look over.
  if (!p.done.includes('last look')) p.done.push('last look');
}

export const writeStart = (c: Ctx, d: ProjectDeps) => write(c, d, 'start', P.startFiles(d.setup.commands()), documentsSchema);

// The steps after the documents, which the owner can skip and start later from the first screen.
export const STEPS = {
  setup: { title: 'Setup', question: 'The next step is the setup: the config, the checks, the git hooks and CI. Without it no debate can start.', run: setUp },
  skills: { title: 'Project skills', question: "The next step is the project's skills: short texts with the rules of one area, which the agents get when their work touches it.", run: writeSkills },
  start: { title: 'Start files', question: 'The next step is CLAUDE.md, which every agent and every Claude session reads, and README.md.', run: writeStart },
};
export type Step = keyof typeof STEPS;


const MAX_READS = 2;

// Runs from wherever the saved state stopped. Every accepted document is on the disk before the next step starts.
export async function planProject(state: State, root: string, { docs, git, skills }: Project['cfg'], d: ProjectDeps): Promise<void> {
  const c = context(state, [], d, skills);
  const w = state.planning!.documents!;
  const document = (step: Simple, ...more: string[]) => {
    const schema = step === 'design' ? designSchema : documentsSchema;
    return write(c, d, step, P.join(TASKS[step], ...more), w.mvp && step !== 'business' ? withLater(schema) : schema);
  };
  const withFacts = async (step: 'business' | 'architecture') => {
    await document(step, P.factsBlock(w.facts));
    w.facts = '';
  };

  await stage(c, 'tell', () => tell(c, d, root, 'What do you start from? Tell everything you know, in any order; you can add as much as you want.', 'What it is, for whom, what people do in it, what must never happen, what you already decided. Order and style do not matter.'));
  await stage(c, 'check', async () => {
    const show = (x: { text: string }) => ((w.understood = x.text), x.text);
    const first = w.understood ? { text: w.understood, questions: [] } : await planner<{ text: string; questions: Question[] }>(c, d, P.UNDERSTOOD, understoodSchema, (x) => (x.text.trim() ? null : '`text` is empty.'));
    await accept(c, d, 'What devloop understood', first, understoodSchema, (x) => (x.text.trim() ? null : '`text` is empty.'), async (x) => (show(x), await d.save(state), x.text));
  });
  if (w.similar) await once(c, 'similar products', () => lookUp(c, d, 'similar products'));
  await once(c, 'mvp', async () => {
    w.mvp = (await d.ask('Is this a first version (an MVP)? Then every step proposes what can wait, and the debates are shorter. Sign-in, separate data, secrets, tests and the security review stay.', { y: 'yes, a first version', n: 'no, everything from the start' })) === 'y';
    d.mvp(w.mvp);
  });
  await stage(c, 'business', () => withFacts('business'));
  await stage(c, 'rules', async () => void (await document('rules')));
  await once(c, 'technologies', () => lookUp(c, d, 'technologies'));
  await stage(c, 'architecture', () => withFacts('architecture'));
  await stage(c, 'design', async () => {
    w.design ??= ({ s: 'static', c: 'clickable', n: 'skip' } as const)[await d.ask('The next step is the design: DESIGN.md and one page you open in the browser.', {
      s: 'a static page: colors, type, components and every screen, one under another',
      c: 'a clickable prototype: you go from screen to screen; a script the agent wrote runs in your browser, without a connection',
      n: 'skip it, the project has no screens',
    }) as 's' | 'c' | 'n'];
    await d.save(state);
    if (w.design !== 'skip') await document('design', P.pageKind(w.design!));
  });
  await stage(c, 'protections', async () => void (await document('protections')));
  await stage(c, 'roadmap', async () => void (await document('roadmap', P.roadmapForm(docs.roadmap, git.branch, d.code))));

  await lastLook(c, d, MAX_READS);
  for (const [name, { question, run }] of Object.entries(STEPS)) {
    await stage(c, name, async () => {
      // A kept draft means that the owner already said yes.
      if (w.draft || w.skills || (await d.ask(question, { y: 'yes, go on', n: 'skip it, it stays on the first screen' })) === 'y') await run(c, d);
    });
  }
  await once(c, 'commit', () => d.commit(w.written));
  state.phase = 'done';
  await d.save(state);
}

export type Change = Documents & { branch: string; content: string };

// What the final answer to a question of the documents changes, accepted by the owner and written. `built` are the files whose code rests on what held until now.
export async function applyAnswer(state: State, e: OpenQuestion, answer: string, built: string[], d: ProjectDeps, checkBranch: (name: string) => string | null, skills: SkillsConfig): Promise<Change> {
  const c = context(state, [], d, skills);
  // The code already does what the answer says, so it needs no branch.
  const branchNeeded = built.length > 0 && !sameAsNow(e, answer);
  const deps: ProjectDeps = {
    ...d,
    check: (step, out, closing) => d.check(step, out, closing) ?? (branchNeeded ? checkBranch((out as Change).branch) : null),
    show: (step, out) => [`${e.id} ${e.question}`, `Until now: ${e.now}\nYour answer: ${answer}`, d.show(step, out), ...(branchNeeded ? [`Code already rests on what held until now (${built.join(', ')}), so this goes into the roadmap as a new branch:\n\n\`${(out as Change).branch}\`: ${(out as Change).content}`] : [])].join('\n\n'),
  };
  return (await write(c, deps, 'change', P.changeDocuments(e, answer, branchNeeded ? built : []), changeSchema, [e.id])) as Change;
}
