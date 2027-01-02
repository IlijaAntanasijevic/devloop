// The owner and the notes: saving, changing and removing one, and the proposals after a debate.
import { call, context } from '../debate/loop.ts';
import { planStatePath, readState, writeState } from '../debate/project.ts';
import type { FullUi, Project, Ui } from '../debate/project.ts';
import * as P from '../debate/prompts.ts';
import { notesSchema } from '../debate/schemas.ts';
import { Pause, Stop } from '../debate/types.ts';
import type { Answer, Deps, Question, State } from '../debate/types.ts';
import { PLACE, PLACES, isNear, isOver, usedText } from './memory.ts';
import type { Memory, Note, Place } from './memory.ts';
import { flat } from './questions.ts';
import { planBranchOf } from './run.ts';

type Saver = Pick<Ui, 'ask' | 'log'> & Partial<Pick<FullUi, 'pick'>>;
// The full screen also has a field for one line; null goes back.
export type NoteUi = Saver & { line(title: string, question: string, o?: { start?: string; optional?: boolean }): Promise<string | null> };

const FOR: Record<Place, string> = { project: 'for this project', habits: 'for all my projects' };
const where = (place: Place) => (place === 'project' ? `${PLACE.project.shown}, in git for everyone who works on it` : `${PLACE.habits.shown}, only on this computer`);

const askPlace = async (ui: Saver, rule: string): Promise<Place> =>
  (await ui.ask(`${rule}\n\nWhere does this hold?`, { p: `${FOR.project}: ${where('project')}`, a: `${FOR.habits}: ${where('habits')}` })) === 'p' ? 'project' : 'habits';

// A note over the limit is saved all the same; the owner can throw some out right away.
async function makeRoom(ui: Saver, memory: Memory, place: Place) {
  const notes = memory.list();
  if (!isOver(notes, place)) return;
  const text = `${PLACE[place].title} take ${usedText(notes, place)}. All of them still go to the agents, but every call costs more and a single rule is easier to miss.`;
  if (!ui.pick) return ui.log(`${text} Remove what is not needed: devloop memory remove <id>`);
  const own = notes.filter((n) => n.place === place);
  const gone = await ui.pick('The notes are over their limit', `${text} Choose what to remove; enter without a choice keeps all.`, own.map((n) => ({ label: n.rule, detail: n.date, on: false })));
  for (const i of gone ?? []) memory.remove(own[i].id);
}

async function save(ui: Saver, memory: Memory, place: Place, note: Parameters<Memory['add']>[1]): Promise<string> {
  const id = memory.add(place, note);
  await makeRoom(ui, memory, place);
  return id;
}

// What the owner types is saved as it is, without an agent.
export async function newNote(ui: NoteUi, memory: Memory) {
  const rule = await ui.line('Remember', 'One short rule in your own words. It is saved as you write it, and the agents get it from their next call on.');
  if (rule === null) return;
  const reason = await ui.line('Remember', `${rule}\n\nWhy? Enter on an empty line leaves the reason out.`, { optional: true });
  if (reason === null) return;
  await save(ui, memory, await askPlace(ui, rule), { rule, reason, from: 'you' });
  ui.log(`Saved: ${rule}`);
}

export async function editNote(ui: NoteUi, memory: Memory, n: Note) {
  const other = PLACES.find((p) => p !== n.place)!;
  const a = await ui.ask(`${n.rule}\n\n${n.reason ? `Why: ${n.reason}\n` : ''}${[PLACE[n.place].title, n.date, n.from === 'you' ? 'you said it' : 'devloop proposed it and you confirmed'].filter(Boolean).join(', ')}`, { b: 'back', e: 'change the rule', w: 'change the reason', m: `move it, so that it holds ${FOR[other]}`, r: 'remove it' });
  if (a === 'e') {
    const rule = await ui.line('Change the rule', 'The agents get the new text from their next call on.', { start: n.rule });
    if (rule) memory.change(n.id, { rule, from: 'you' });
  }
  if (a === 'w') {
    const reason = await ui.line('Change the reason', n.rule, { start: n.reason, optional: true });
    if (reason !== null) memory.change(n.id, { reason });
  }
  if (a === 'm') memory.change(n.id, { place: other });
  if (a === 'r' && (await ui.ask(`Remove this note?\n\n${n.rule}`, { n: 'no', y: 'yes, remove it' })) === 'y') memory.remove(n.id);
  if (a !== 'b' && a !== 'r') await makeRoom(ui, memory, a === 'm' ? other : n.place);
}

type Proposed = { notes: { answer: number; rule: string; reason: string; place: Place; replaces: string }[]; cleanup: { ids: string[]; rule: string; reason: string; why: string }[] };
const MAX = 3;

// Once after a done debate, from the answers of its plan and its own. Returns what was saved, or empty. A problem here never changes the result of the debate.
export async function afterDebate(p: Project, state: State, deps: Deps, ui: Ui): Promise<string> {
  const planPath = planStatePath(p, planBranchOf(state.planPath ?? '') || state.branch);
  const plan = await readState(planPath);
  // A postponed question has no decision of the owner yet.
  const fresh = (s?: State): Answer[] => (s?.answers ?? []).slice(s?.noted ?? 0).filter((a) => !a.postponed);
  const said = [...fresh(plan), ...fresh(state)];
  if (!said.length) return '';
  const { memory } = deps;
  const saver: Saver = { ask: deps.ask, log: deps.log, ...('pick' in ui && { pick: (ui as FullUi).pick }) };
  const saved: string[] = [];
  // The offered answer as the terminal returns it; any other text is the owner's own words, and null refuses the rest.
  const offer = async (question: string, options: Question['options'], n: number, total: number) => {
    const a = await deps.answer('devloop', { question, options }, n, total);
    const at = options.findIndex((o) => a === `${o.label}: ${o.description}`);
    return { at, own: at < 0 && typeof a === 'string' ? a : '', stop: typeof a !== 'string' };
  };
  try {
    const before = memory.list();
    const near = PLACES.filter((x) => isNear(before, x));
    const c = context(state, [], deps, { base: {}, byPath: [] });
    const { output } = await call<Proposed>(c, 'note-taker', `note-taker-${state.calls.length}`, P.proposeNotes(said, before, near.map((x) => PLACE[x].title)), notesSchema);
    const known = (id: string) => memory.list().find((n) => n.id === id);
    // Only what comes from an answer of the owner, and changes only a note that exists.
    const notes = output.notes.filter((x) => said[x.answer - 1] && flat(x.rule) && (!x.replaces || known(x.replaces))).slice(0, MAX);
    const cleanup = output.cleanup.filter((x) => x.ids.length && (flat(x.rule) ? x.ids.length > 1 : true) && near.some((place) => x.ids.every((id) => known(id)?.place === place))).slice(0, MAX);
    const total = notes.length + cleanup.length;
    let n = 0;
    let stopped = false;
    for (const x of notes) {
      if (stopped) break;
      const old = x.replaces ? known(x.replaces) : undefined;
      if (x.replaces && !old) continue;
      const { question, answer } = said[x.answer - 1];
      const places = old ? [old.place] : [x.place, ...PLACES.filter((y) => y !== x.place)];
      const text = `${old ? 'Change this note' : 'Remember this'}?\n\n${old ? `Now: ${old.rule}\nNew: ` : ''}${flat(x.rule)}${x.reason ? `\nWhy: ${flat(x.reason)}` : ''}\n\nFrom your answer to: ${flat(question)}\nYou said: ${flat(answer)}`;
      const r = await offer(text, [...places.map((y) => ({ label: old ? 'change it' : `save it ${FOR[y]}`, description: where(y) })), { label: 'do not save it', description: old ? 'the old note stays' : 'nothing is remembered' }], ++n, total);
      stopped = r.stop;
      if (stopped || r.at === places.length) continue;
      const note = r.own ? { rule: r.own, reason: '', from: 'you' as const } : { rule: flat(x.rule), reason: flat(x.reason), from: 'devloop' as const };
      if (old) {
        saved.push(memory.change(old.id, note));
        await makeRoom(saver, memory, old.place);
      } else saved.push(await save(saver, memory, r.own ? await askPlace(saver, r.own) : places[r.at], note));
    }
    for (const x of cleanup) {
      if (stopped) break;
      // An earlier answer can have changed or removed one of them.
      const old = x.ids.map(known);
      if (old.some((o) => !o)) continue;
      const rule = flat(x.rule);
      const r = await offer(`${PLACE[old[0]!.place].title} are almost full (${usedText(memory.list(), old[0]!.place)}). ${rule ? 'Merge these notes' : 'Remove this'}?\n\n${old.map((o) => `- ${o!.rule}`).join('\n')}${rule ? `\n\nInto: ${rule}${x.reason ? `\nWhy: ${flat(x.reason)}` : ''}` : ''}\n\n${flat(x.why)}`, [{ label: rule ? 'merge them' : 'remove', description: 'the old text is deleted' }, { label: 'leave them', description: 'nothing changes' }], ++n, total);
      stopped = r.stop;
      if (stopped || r.at === 1) continue;
      const text = r.own || rule;
      // The new one first, so that a crash in between loses nothing.
      if (text) saved.push(memory.add(old[0]!.place, { rule: text, reason: r.own ? '' : flat(x.reason), from: r.own ? 'you' : 'devloop' }));
      for (const id of x.ids) memory.remove(id);
    }
  } catch (e) {
    if (!(e instanceof Stop || e instanceof Pause)) throw e;
    return `The notes were not proposed to the end: ${e.message}.${saved.length ? ` Saved: ${saved.join(', ')}.` : ''}`;
  }
  state.noted = state.answers.length;
  await deps.save(state);
  if (plan) writeState(planPath, { ...plan, noted: plan.answers.length });
  // The rules and not the IDs: a changed note keeps the name of its file.
  const rules = memory.list().filter((x) => saved.includes(x.id)).map((x) => `- ${x.rule}`);
  return rules.length ? `Notes saved:\n${rules.join('\n')}\nThe agents get them from now on; "Memory" on the first screen changes them.` : '';
}
