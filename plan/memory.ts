// What the owner wants every agent to know: one short rule per file, for all projects in ~/.devloop/memory and for one project in its .claude/devloop/memory.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { clean } from '../debate/events.ts';
import { flat } from './questions.ts';
import { slug } from './rules.ts';

export const PROJECT_NOTES = '.claude/devloop/memory';
const HABITS = '.devloop/memory';

export type Place = 'project' | 'habits';
export const PLACES: Place[] = ['project', 'habits'];
export const PLACE: Record<Place, { title: string; shown: string }> = {
  project: { title: 'Rules of this project', shown: PROJECT_NOTES },
  habits: { title: 'Your habits, for every project', shown: `~/${HABITS}` },
};
// `from` is who worded it: the owner, or devloop from an answer of the owner, who then confirmed it.
export type Note = { id: string; place: Place; rule: string; reason: string; date: string; from: 'you' | 'devloop' };
type NewNote = Pick<Note, 'rule' | 'reason' | 'from'>;

// Characters per place, as the agents get them. Over it a note is still saved and sent; near it devloop proposes what to merge.
export const CAP = 4000;
const NEAR = 0.8;

// `root` is empty outside a git repo; then there are only habits.
const dirOf = (root: string, place: Place) => (place === 'habits' ? join(homedir(), HABITS) : root && join(root, PROJECT_NOTES));
const pathOf = (root: string, { place, id }: Pick<Note, 'place' | 'id'>) => join(dirOf(root, place), `${id.slice(place.length + 1)}.md`);

// The text of every note by its path.
function files(root: string, places = PLACES): Map<string, string> {
  return new Map(places.flatMap((place) => {
    const dir = dirOf(root, place);
    return dir && existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f): [string, string] => [join(dir, f), readFileSync(join(dir, f), 'utf8')]) : [];
  }));
}

const FIELD = /^- (Reason|Date|From):(.*)$/gm;
// A file written by hand can be only the rule.
function parse(place: Place, path: string, text: string): Note {
  const fields = Object.fromEntries([...text.matchAll(FIELD)].map(([, k, v]) => [k, flat(v)]));
  return { id: `${place}/${basename(path, '.md')}`, place, rule: flat(text.replace(FIELD, '').replace(/^#+ /gm, '')), reason: fields.Reason ?? '', date: fields.Date ?? '', from: fields.From === 'devloop' ? 'devloop' : 'you' };
}
const render = (n: NewNote & { date: string }) => `# ${flat(n.rule)}\n\n${n.reason ? `- Reason: ${flat(n.reason)}\n` : ''}- Date: ${n.date}\n- From: ${n.from}\n`;

// The day on this computer, not in UTC.
const today = () => new Date().toLocaleDateString('sv-SE');

export const listNotes = (root: string): Note[] =>
  PLACES.flatMap((place) => [...files(root, [place])].map(([path, text]) => parse(place, path, text)).filter((n) => n.rule).sort((a, b) => a.date.localeCompare(b.date)));

export const noteLine = (n: Pick<Note, 'rule' | 'reason'>) => `- ${n.rule}${n.reason ? ` (why: ${n.reason})` : ''}`;
const sizeOf = (notes: Note[], place: Place) => notes.filter((n) => n.place === place).reduce((sum, n) => sum + noteLine(n).length + 1, 0);
export const usedText = (notes: Note[], place: Place) => `${sizeOf(notes, place)} of ${CAP} characters`;
export const isNear = (notes: Note[], place: Place) => sizeOf(notes, place) >= CAP * NEAR;
export const isOver = (notes: Note[], place: Place) => sizeOf(notes, place) > CAP;

// The notes for the time of a run. It remembers what it has seen and written itself, so a change by an agent is found.
export function openMemory(root: string) {
  let known = files(root);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    known.set(path, text);
  };
  const list = () => listNotes(root);
  const find = (id: string) => {
    const note = list().find((n) => n.id === id);
    if (!note) throw new Error(`There is no note "${id}". devloop memory lists them.`);
    return note;
  };
  const add = (place: Place, note: NewNote): string => {
    if (!flat(note.rule)) throw new Error('A note needs a text.');
    if (!dirOf(root, place)) throw new Error('This folder is not in a git repo, so it has no notes of its own.');
    const name = slug(note.rule, 'note');
    let id = `${place}/${name}`;
    for (let n = 2; existsSync(pathOf(root, { place, id })); n++) id = `${place}/${name}-${n}`;
    write(pathOf(root, { place, id }), render({ ...note, date: today() }));
    return id;
  };
  const remove = (id: string) => {
    const path = pathOf(root, find(id));
    rmSync(path);
    known.delete(path);
  };
  return {
    list,
    add,
    remove,
    // Returns the ID, which changes only with the place.
    change(id: string, change: Partial<NewNote & { place: Place }>): string {
      const old = find(id);
      const note = { ...old, ...change };
      if (note.place !== old.place) {
        const moved = add(note.place, note);
        remove(id);
        return moved;
      }
      if (!flat(note.rule)) throw new Error('A note needs a text.');
      write(pathOf(root, old), render({ ...note, date: today() }));
      return id;
    },
    // What somebody else changed in the files since the last look, or null.
    changes(): string | null {
      const now = files(root);
      const text = [...new Set([...known.keys(), ...now.keys()])].filter((p) => known.get(p) !== now.get(p)).map((p) => {
        const [old, next] = [known.get(p), now.get(p)].map((x) => x && clean(x).trim());
        return `${p}\n${[old !== undefined && `before:\n${old}`, next === undefined ? 'now it is deleted' : `now:\n${next}`].filter(Boolean).join('\n')}`;
      });
      return text.join('\n\n') || null;
    },
    keep: () => void (known = files(root)),
    restore() {
      for (const path of files(root).keys()) if (!known.has(path)) rmSync(path);
      for (const [path, text] of known) write(path, text);
    },
  };
}
export type Memory = ReturnType<typeof openMemory>;

const COMMANDS = `Usage:
  devloop memory                                             the notes, with their IDs
  devloop memory add --project|--habit [--reason <why>] <rule>
  devloop memory edit <id> [--project|--habit] [--reason <why>] [<rule>]
  devloop memory remove <id>...`;

// `devloop memory`, also for the skill /devloop:remember. Returns what to print; throws with a message.
export function memoryCommand(root: string, argv: string[]): string {
  const [what = 'list', ...rest] = argv;
  const { values, positionals } = (() => {
    try {
      return parseArgs({ args: rest, allowPositionals: true, options: { project: { type: 'boolean' }, habit: { type: 'boolean' }, reason: { type: 'string' } } });
    } catch (e) {
      throw new Error(`${(e as Error).message}\n\n${COMMANDS}`);
    }
  })();
  const memory = openMemory(root);
  const place = values.project === values.habit ? undefined : values.project ? 'project' : 'habits';
  const both = values.project && values.habit;
  const said = (text: string, at: Place) => `${text}${isOver(memory.list(), at) ? `\n${PLACE[at].title}: ${usedText(memory.list(), at)}. All of them still go to the agents. Remove what is not needed: devloop memory remove <id>` : ''}`;
  if (what === 'list' && !rest.length) {
    const notes = memory.list();
    return PLACES.map((p) => {
      const own = notes.filter((n) => n.place === p);
      return [`${PLACE[p].title} (${PLACE[p].shown}), ${usedText(notes, p)}`, ...(own.length ? own.map((n) => `  ${n.id}\n    ${n.rule}${n.reason ? `\n    Why: ${n.reason}` : ''}\n    ${[n.date, `from ${n.from}`].filter(Boolean).join(', ')}`) : ['  No notes.'])].join('\n');
    }).join('\n\n');
  }
  if (what === 'add' && place && positionals.length === 1) {
    const id = memory.add(place, { rule: positionals[0], reason: values.reason ?? '', from: 'you' });
    return said(`Saved as ${id}. The agents get it from their next call on.`, place);
  }
  const [id, rule] = positionals;
  if (what === 'edit' && id && positionals.length <= 2 && !both && (rule !== undefined || place || values.reason !== undefined)) {
    const now = memory.change(id, { from: 'you', ...(rule !== undefined && { rule }), ...(values.reason !== undefined && { reason: values.reason }), ...(place && { place }) });
    return said(`Changed: ${now}.`, now.startsWith('project/') ? 'project' : 'habits');
  }
  if (what === 'remove' && id && !place && !both && values.reason === undefined) {
    // All of them or none.
    const known = memory.list().map((n) => n.id);
    const unknown = positionals.filter((x) => !known.includes(x));
    if (unknown.length) throw new Error(`There is no note "${unknown.join('", "')}". devloop memory lists them.`);
    for (const x of new Set(positionals)) memory.remove(x);
    return `Removed: ${positionals.join(', ')}.`;
  }
  throw new Error(COMMANDS);
}
