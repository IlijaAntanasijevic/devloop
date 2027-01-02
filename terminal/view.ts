// What the run screen shows: the full-screen side of the debate's Ui, kept outside React because the loop writes to it.
import { clean } from '../debate/events.ts';
import type { Choosable, FullUi } from '../debate/project.ts';
import { LATER, marks, sleepUntil } from '../debate/terminal.ts';
import { Pause } from '../debate/types.ts';
import type { Memory } from '../plan/memory.ts';
import { newNote } from '../plan/notes.ts';
import type { NoteUi } from '../plan/notes.ts';
import type { ImplementerOutput, Judgement, Limits, Review, State, VerifyResult, Way } from '../debate/types.ts';
import { markdownLines } from './pages.ts';
import type { TextLine } from './pages.ts';

export type Entry = { kind: 'tool' | 'input' | 'result' | 'text'; text: string };
// One agent call or check; a task without `ms` still runs. A `note` is a message of the script itself.
export type Task = { name: string; started: number; ms?: number; ok?: boolean; summary?: string; note?: boolean; context?: string; thinking: boolean; entries: Entry[]; changed: Set<string> };
export type Prompt = {
  id: number;
  title: string;
  question: string;
  // A whole text to read instead of a question.
  text?: TextLine[];
  // Under the question: why it can or cannot wait, and what was asked back.
  about?: string[];
  options: { key: string; label: string; detail?: string }[];
  // The keys of the options that take the owner's own words.
  own?: string[];
  // Instead of options: a field for long text, or a list to turn on and off. `done` without text goes back or stops.
  long?: boolean;
  list?: Choosable[];
  sum?(chosen: number[]): string;
  // The field for the owner's words starts with this text, and may be sent empty.
  start?: string;
  optional?: boolean;
  done(key: string, own?: string): void;
};

// Enough to scroll back through one call; the whole transcript stays with the CLI.
const MAX_ENTRIES = 200;
const MAX_CHARS = 2000;

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

// One line for a finished call, from its answer.
export function summary(output: unknown, changed: number): string {
  const o = (output ?? {}) as Partial<Review & Judgement & ImplementerOutput>;
  if (o.questions?.length) return plural(o.questions.length, 'question');
  if (o.findings) return o.findings.length ? `${plural(o.findings.length, 'finding')}, ${o.findings.filter((f) => f.blocking).length} blocking` : 'no findings';
  if (o.decisions) return `${o.decisions.filter((d) => d.verdict === 'upheld').length} upheld, ${o.decisions.filter((d) => d.verdict === 'dismissed').length} dismissed`;
  return changed ? `changed ${plural(changed, 'file')}` : 'done';
}

const PROJECT = [['Idea', 'tell'], ['Check', 'check'], ['Business', 'business'], ['Rules', 'rules'], ['Architecture', 'architecture'], ['Design', 'design'], ['Protections', 'protections'], ['Roadmap', 'roadmap'], ['Last look', 'last look'], ['Setup', 'setup'], ['Skills', 'skills'], ['Start files', 'start'], ['Commit', 'commit']];
const IDEA = [['Change', 'tell'], ['What it touches', 'affected'], ['Edits', 'edits'], ['Last look', 'last look']];

export type Mark = 'done' | 'now' | 'todo';
export function phases(s: State): { label: string; mark: Mark }[] {
  const marked = (labels: string[], at: number) => labels.map((label, i) => ({ label, mark: (i < at ? 'done' : i === at ? 'now' : 'todo') as Mark }));
  if (s.planning) {
    const { job, done, shared, task } = s.planning;
    if (job === 'compare' || job === 'late' || job === 'change' || job === 'step') return marked([job === 'step' ? task : job === 'compare' ? 'Compare' : 'Late answer'], s.phase === 'done' ? 1 : 0);
    const steps = job === 'project' ? PROJECT : job === 'idea' ? IDEA : [...(shared ? [['Shared', 'shared']] : []), ['Draft', 'draft'], ['Questions', 'critic'], ['Plan', 'accept']];
    const at = steps.findIndex(([, step]) => !done.includes(step));
    return marked(steps.map(([label]) => label), s.phase === 'done' || at < 0 ? steps.length : at);
  }
  const log = s.rounds.find((r) => r.phase === s.phase && r.round === s.round);
  // Within a round the critic comes after verify.
  if (s.phase === 'late') return marked(['Late answer', 'Critique'], log?.verify ? 1 : 0);
  const at = { planning: 0, implementation: log?.verify ? 1 : 0, review: 2, tools: 3, done: 4, stopped: -1 }[s.phase];
  return marked(['Implement', 'Critique', 'Review', ...(s.mvp ? [] : ['Checks'])], at);
}

// `away` is what the owner chose before the start: how the work goes on without them.
export function runView(away?: Way) {
  const subscribers = new Set<() => void>();
  let version = 0;
  let ids = 0;
  const changed = () => {
    version++;
    subscribers.forEach((f) => f());
  };
  const view = {
    state: undefined as State | undefined,
    limits: (): Limits => ({}),
    tasks: [] as Task[],
    // Parallel reviewers can both ask; the first one is on the screen.
    prompts: [] as Prompt[],
    wait: undefined as { at: number; why: string } | undefined,
    pausing: false,
    away,
    // The project's remembered way, asked for when the switch goes on.
    later: (): Way | '' => '',
    async toggleAway() {
      if (view.away) view.away = undefined;
      else {
        view.away = view.later() || (await prompt({ title: 'You go away', question: 'How does the work go on without an answer? A question that blocks still waits for you.', options: [{ key: 'r', label: 'by the recommendation' }, { key: 'o', label: 'leave that part out' }] }, (key): Way => (key === 'r' ? 'recommendation' : 'leave-out')));
      }
      changed();
    },
    memory: undefined as Memory | undefined,
    // The agents go on while the owner writes.
    async remember() {
      if (view.memory) await newNote(notes, view.memory);
    },
    togglePause() {
      view.pausing = !view.pausing;
      changed();
    },
    subscribe(f: () => void) {
      subscribers.add(f);
      return () => void subscribers.delete(f);
    },
    version: () => version,
  };

  const running = (name: string) => view.tasks.findLast((t) => t.name === name && t.ms === undefined);
  function add(name: string, kind: Entry['kind'], text: string) {
    const task = running(name);
    if (!task || !text.trim()) return;
    task.entries.push({ kind, text: clean(text).trimEnd().slice(0, MAX_CHARS) });
    task.entries.splice(0, task.entries.length - MAX_ENTRIES);
    if (kind === 'tool' || kind === 'result') task.thinking = kind === 'result';
    changed();
  }

  async function track<T>(name: string, thinking: boolean, call: () => Promise<T>, result: (r: T, t: Task) => { ok: boolean; summary: string }): Promise<T> {
    const task: Task = { name, started: Date.now(), thinking, entries: [], changed: new Set() };
    view.tasks.push(task);
    changed();
    try {
      const r = await call();
      Object.assign(task, result(r, task));
      return r;
    } catch (e) {
      Object.assign(task, { ok: false, summary: clean((e as Error).message) });
      throw e;
    } finally {
      task.ms = Date.now() - task.started;
      changed();
    }
  }

  const prompt = <T>(p: Omit<Prompt, 'id' | 'done'>, value: (key: string, own?: string) => T) =>
    new Promise<T>((resolve) => {
      const item: Prompt = {
        ...p,
        id: ++ids,
        done(key, own) {
          view.prompts.splice(view.prompts.indexOf(item), 1);
          changed();
          resolve(value(key, own));
        },
      };
      view.prompts.push(item);
      changed();
    });

  const ui: FullUi = {
    write: (title, hint) => prompt({ title, question: hint, options: [], long: true }, (_, own) => own ?? null),
    pick: (title, text, list, sum) => prompt({ title, question: text, options: [], list, sum }, (_, own): number[] | null => (own === undefined ? null : JSON.parse(own))),
    ask: (question, choices) =>
      prompt({ title: 'devloop asks', question: clean(question), options: Object.entries(choices).map(([key, label]) => ({ key, label })) }, (key) => key),
    answer: (agent, q, n, total, talk = []) =>
      prompt(
        {
          title: total > 1 ? `${agent} asks, question ${n} of ${total}` : `${agent} asks`,
          question: clean(q.question),
          about: [marks(q), ...talk].filter(Boolean).map(clean),
          options: [
            ...q.options.map((o, i) => ({ key: String(i + 1), label: clean(o.label), detail: clean(o.description) })),
            { key: 'o', label: 'other answer', detail: 'in your own words' },
            ...(agent === 'devloop' ? [] : [{ key: 'a', label: 'ask back', detail: `${agent} answers, and this question stays open` }]),
            ...(q.blocks === undefined ? [] : [{ key: 'l', label: 'answer later', detail: q.blocks ? LATER.yes : LATER.no }]),
            view.state?.planning || !view.state || view.state.phase === 'done' ? { key: 's', label: 'stop', detail: 'what is finished stays saved' } : { key: 's', label: 'stop the debate', detail: 'it cannot be resumed' },
          ],
          own: ['o', 'a'],
        },
        (key, own) => {
          if (key === 's') return null;
          if (key === 'l') return { later: true as const };
          if (key === 'a') return { ask: own! };
          const o = q.options[Number(key) - 1];
          return own ?? `${o.label}: ${o.description}`;
        },
      ),
    confirm: (title, markdown) =>
      prompt(
        {
          title,
          question: '',
          text: markdownLines(markdown),
          options: [{ key: 'y', label: 'accept' }, { key: 'c', label: 'change', detail: 'write what to change' }, { key: 's', label: 'stop', detail: 'what is finished stays saved' }],
          own: ['c'],
        },
        (key, own) => (key === 'y' ? true : key === 'c' ? own! : null),
      ),
    log(line) {
      // The status line of a step says what the screen already shows.
      if (/^\[\d+%\]/.test(line)) return;
      view.tasks.push({ name: line, note: true, started: Date.now(), ms: 0, thinking: false, entries: [], changed: new Set() });
      changed();
    },
    async waitUntil(at, why) {
      view.wait = { at, why };
      changed();
      try {
        await sleepUntil(at, () => {
          // This step has not started its call, so it can stop here; the other reviewer may still run and finishes first.
          if (view.pausing && view.tasks.every((t) => t.ms !== undefined)) throw new Pause('you paused it');
        });
      } finally {
        view.wait = undefined;
        changed();
      }
    },
    listen: (name) => ({
      tool(line) {
        const [, text, context] = /^(.*?)(?: · (\d+k) tokens in context)?$/s.exec(line)!;
        const task = running(name);
        if (task && context) task.context = context;
        add(name, 'tool', text);
      },
      detail(kind, text) {
        if (kind === 'changed') running(name)?.changed.add(text);
        else add(name, kind, text);
      },
      stderr: (text) => add(name, 'text', text),
    }),
    watch(deps, state) {
      view.state = state;
      view.limits = deps.limits;
      view.later = deps.questions.later;
      view.memory = deps.memory;
      return {
        ...deps,
        away: () => view.away,
        paused: () => view.pausing,
        callAgent: (req) => track(req.name, true, () => deps.callAgent(req), (r, t) => ({ ok: true, summary: summary(r.output, t.changed.size) })),
        verify: () => track('verify', false, deps.verify, (r: VerifyResult) => ({ ok: r.ok, summary: r.ok ? 'green' : `red, full log: ${r.log}` })),
        async save(s) {
          await deps.save(s);
          changed();
        },
      };
    },
  };
  const notes: NoteUi = {
    ...ui,
    line: (title, question, o = {}) =>
      prompt({ title, question, options: [{ key: 'o', label: 'write it' }, { key: 'c', label: 'go back', detail: 'nothing is saved' }], own: ['o'], ...o }, (key, own) => (key === 'o' ? (own ?? '') : null)),
  };
  return { view, ui, notes };
}
export type View = ReturnType<typeof runView>['view'];
