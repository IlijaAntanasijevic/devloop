// The full-screen terminal: `devloop`, and `devloop debate <plan.md>` without --plain.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Box, Text, render, useAnimation, useApp, useInput, useWindowSize } from 'ink';
import type { DOMElement } from 'ink';
import { useRef, useState, useSyncExternalStore } from 'react';
import { clock, dateTime } from '../debate/limits.ts';
import { costText, progress, roundIn } from '../debate/loop.ts';
import { canFinish, finishReview, readCli, run } from '../debate/main.ts';
import { openProject, unknownProfile } from '../debate/project.ts';
import type { FullUi, Outcome, Project, Ui } from '../debate/project.ts';
import { parsePlan } from '../debate/plan.ts';
import { guideText, markReviewed, openPoints } from '../debate/review.ts';
import { mergeConfig } from '../init/init.mjs';
import { answerQuestion, continuePlan, newPlan } from '../plan/run.ts';
import type { PlanJob } from '../plan/run.ts';
import type { ProjectChoice } from '../plan/project.ts';
import { PLACE, PLACES, isNear, listNotes, openMemory, usedText } from '../plan/memory.ts';
import { editNote, newNote } from '../plan/notes.ts';
import { PROJECT } from '../plan/questions.ts';
import { STEPS } from '../plan/project.ts';
import type { Step } from '../plan/project.ts';
import { answerInDocuments, changeIdea, continueMvp, projectStep, shortBranches, startProject } from '../plan/start.ts';
import { time } from '../debate/stats.ts';
import { left } from '../debate/terminal.ts';
import type { Way, Window } from '../debate/types.ts';
import { HELP, configText, markdownLines, reportText } from './pages.ts';
import type { TextLine } from './pages.ts';
import { change, changePlan, changeProject, firstChoice, firstPlan, firstProject, hints, lines, planHeld, planHints, planJob, planLines, projectHints, projectLines, remember, resumable, savedText, toState, waitsFor } from './setup.ts';
import type { Choice, Context, Line, Plan } from './setup.ts';
import { C, Dim, Lines, LongText, Menu, PickList, Question, Screen, Scroll } from './ui.tsx';
import { phases, runView } from './view.ts';
import type { Entry, Prompt, Task, View } from './view.ts';

type Page = 'report' | 'config' | 'help';
type Where = 'home' | 'looks' | 'guide' | 'memory' | 'setup' | 'plan' | 'project' | 'questions' | 'run' | Page;
// What the first screen can open: a screen, the settings for a debate, or an unfinished plan by its branch.
type Pick = Where | 'resume' | 'new' | 'go on' | 'idea' | 'finish' | 'mvp' | `step ${Step}` | 'quit' | `continue ${string}`;

const Problem = ({ text }: { text: string }) => <Box flexShrink={0} marginBottom={1} paddingX={1} backgroundColor={C.turn}><Text color={C.onTurn}>! {text}</Text></Box>;

function Home({ project, showCost, go }: { project: Project; showCost: boolean; go(to: Pick): void }) {
  const saved = resumable(project);
  const active = saved && saved.phase !== 'done';
  const answered = project.open.filter((e) => e.answer).length;
  const looks = project.git ? openPoints(project).length : 0;
  // Also after the switch to full debates, while code of the first version waits for one.
  const mvp = project.git && project.documents !== 'started' && (project.cfg.mvp || shortBranches(project).length > 0);
  const start = project.problem
    ? []
    : [
        ...(canFinish(project) ? [{ id: 'finish' as const, label: 'Finish the review', detail: 'what the short debate left out' }] : []),
        ...(active ? [{ id: 'resume' as const, label: 'Resume the debate', detail: savedText(saved, showCost) }] : []),
        { id: 'new' as const, label: 'New debate', detail: active ? 'replaces the saved one' : undefined },
      ];
  useInput((input) => input === 'q' && go('quit'));
  return (
    <Screen title={project.branch || 'no branch'} keys="↑↓ move  enter open  ? help  q quit">
      <Menu<Pick>
        onPick={go}
        items={[
          ...start,
          ...(looks ? [{ id: 'looks' as const, label: `Code to look at (${looks})`, detail: 'what to read yourself, and why' }] : []),
          ...(project.documents === 'started' ? [{ id: 'go on' as const, label: 'Continue the project' }] : []),
          ...(project.documents !== 'done' ? [{ id: 'project' as const, label: 'New project', detail: project.documents === 'started' ? 'starts over' : 'from an idea to the first branch' }] : []),
          ...project.unfinished.map((x) => ({ id: `continue ${x.branch}` as const, label: `Continue the plan ${x.branch}`, detail: x.detail })),
          ...(project.git ? [{ id: 'plan' as const, label: 'New plan' }] : []),
          ...(project.open.length ? [{ id: 'questions' as const, label: `Open questions (${project.open.length})`, detail: answered ? `${answered} answered in the file` : undefined }] : []),
          ...(project.documents === 'done' ? [{ id: 'idea' as const, label: project.changing ? 'Continue the change' : 'Change the idea', detail: project.changing ? 'a change of the idea that is not finished' : 'updates every document it affects' }] : []),
          ...(mvp ? [{ id: 'mvp' as const, label: 'Go on from the MVP', detail: 'what waited, and a full debate over its code' }] : []),
          ...project.missing.map((s) => ({ id: `step ${s}` as const, label: STEPS[s].title, detail: s === 'skills' ? 'the rules of each area for the agents' : 'CLAUDE.md and README.md' })),
          ...(existsSync(join(project.dir, 'report.md')) ? [{ id: 'report' as const, label: 'Last report' }] : []),
          ...(project.git ? [{ id: 'memory' as const, label: 'Memory', detail: fullPlaces(project.root) || undefined }, { id: 'config' as const, label: 'Config' }] : []),
          ...(project.git ? [{ id: 'step setup' as const, label: STEPS.setup.title, detail: 'config, checks, git hooks and CI' }] : []),
          { id: 'help', label: 'Help' },
          { id: 'quit', label: 'Quit' },
        ]}
      >
        {project.problem && <Problem text={project.problem} />}
      </Menu>
    </Screen>
  );
}

function Questions({ project, onPick, onBack }: { project: Project; onPick(id: string): void; onBack(): void }) {
  useInput((input, key) => (key.escape || input === 'q') && onBack());
  return (
    <Screen title="open questions" keys="↑↓ move  enter answer  esc back">
      <Menu
        onPick={onPick}
        items={project.open.map((e) => ({ id: e.id, label: `${e.id} ${e.question}`, detail: e.answer ? 'answered in the file' : `${e.branch === PROJECT ? 'the documents' : e.branch}, ${e.blocks ? 'blocks' : e.sensitive ? `needed before the merge (${e.sensitive})` : `for now: ${e.now}`}` }))}
      />
    </Screen>
  );
}

function Looks({ project, onPick, onBack }: { project: Project; onPick(branch: string): void; onBack(): void }) {
  useInput((input, key) => (key.escape || input === 'q') && onBack());
  return (
    <Screen title="code to look at" keys="↑↓ move  enter open  esc back">
      <Menu onPick={onPick} items={openPoints(project).map((p) => ({ id: p.branch, label: `${p.branch}, about ${p.minutes} minutes`, detail: p.why.join('; ') }))} />
    </Screen>
  );
}

const fullPlaces = (root: string) => {
  const notes = listNotes(root);
  return PLACES.filter((p) => isNear(notes, p)).map((p) => `${PLACE[p].title}: ${usedText(notes, p)}`).join('; ');
};

// The notes of both places; what the owner does with one goes through the same questions as in a run.
function Notes({ root, onHelp, onBack }: { root: string; onHelp(): void; onBack(): void }) {
  const [memory] = useState(() => openMemory(root));
  const [{ view, notes: ui }] = useState(() => runView());
  useSyncExternalStore(view.subscribe, view.version);
  const [prompt] = view.prompts;
  useInput((input, key) => {
    if (key.escape || input === 'q') onBack();
    if (input === '?') onHelp();
  }, { isActive: !prompt });
  if (prompt) return <Screen title="memory" keys={promptKeys(prompt)}>{prompt.list ? <PickList key={prompt.id} prompt={prompt} /> : <Question key={prompt.id} prompt={prompt} />}</Screen>;
  const all = memory.list();
  return (
    <Screen title="memory" keys="↑↓ move  enter open  ? help  esc back">
      <Menu
        onPick={(id) => void (id ? editNote(ui, memory, all.find((n) => n.id === id)!) : newNote(ui, memory))}
        items={[{ id: '', label: 'Add a note' }, ...all.map((n) => ({ id: n.id, label: n.rule, detail: [n.place === 'project' ? 'this project' : 'every project', n.date].filter(Boolean).join(', ') }))]}
      >
        {PLACES.map((p) => <Box key={p} flexShrink={0}><Dim>{PLACE[p].title} ({PLACE[p].shown}): {usedText(all, p)}</Dim></Box>)}
        <Text> </Text>
      </Menu>
    </Screen>
  );
}

const LABEL_WIDTH = 30;
const VALUE_WIDTH = 11;

type SettingsProps<F extends string> = { title: string; keys: string; all: Line<F>[]; hints: string[]; ready: boolean; onChange(field: F, by: 1 | -1): void; onStart(): void; onBack(): void };

// Lines with values the owner changes; the last one starts.
function Settings<F extends string>({ title, keys, all, hints, ready, onChange, onStart, onBack }: SettingsProps<F>) {
  const [row, setRow] = useState(0);
  const [col, setCol] = useState(0);
  const { columns } = useWindowSize();
  const chosen = useRef<DOMElement>(null);
  const at = Math.min(row, all.length - 1);
  const field = all[at].fields[Math.min(col, all[at].fields.length - 1)];
  useInput((_, key) => {
    if (key.escape) onBack();
    if (key.upArrow) setRow((at + all.length - 1) % all.length);
    if (key.downArrow) setRow((at + 1) % all.length);
    if (key.tab) setCol(1 - col);
    if (key.leftArrow) onChange(field.field, -1);
    if (key.rightArrow) onChange(field.field, 1);
    // The first enter goes to the start line and the second one starts, because a start spends money.
    if (key.return && at < all.length - 1) setRow(all.length - 1);
    else if (key.return && ready) onStart();
  });
  return (
    <Screen title={title} keys={keys}>
      <Scroll show={chosen}>
        {all.map((l, i) => (
          <Box key={l.label} ref={i === at ? chosen : undefined} flexShrink={0} marginTop={l.label ? 0 : 1} backgroundColor={l.label ? (i === at ? C.selected : undefined) : C.turn}>
            <Box flexShrink={0} width={l.label ? 2 + Math.max(8, Math.min(LABEL_WIDTH, columns - 4 - 2 * VALUE_WIDTH)) : 2}>
              <Text color={l.label ? C.text : C.onTurn} wrap="truncate-end">{i === at ? '› ' : '  '}{l.label}</Text>
            </Box>
            {l.fields.map((f) => {
              const now = i === at && f === field;
              return (
                <Box key={f.field} width={l.fields.length > 1 ? VALUE_WIDTH : undefined}>
                  <Text color={!l.label ? C.onTurn : f.fixed ? C.dim : C.text} bold={now} wrap={f.field === 'plan' ? 'truncate-start' : 'truncate-end'}>{now && l.label && !f.fixed ? `‹${f.value}›` : ` ${f.value}`}</Text>
                </Box>
              );
            })}
          </Box>
        ))}
        <Text> </Text>
        {hints.map((h) => <Text key={h} color={C.text}>! {h}</Text>)}
      </Scroll>
    </Screen>
  );
}

const SIGN = { done: '✓', now: '●', todo: '○' };
const BAR = 10;
const DAY_MS = 86_400_000;

function Limit({ name, window: w }: { name: string; window?: Window }) {
  if (!w || w.resetsAt <= Date.now()) return null;
  const full = Math.min(BAR, Math.round((w.percent / 100) * BAR));
  return <Text color={C.dim} wrap="truncate-end">{name.padEnd(9)}<Text color={C.text}>{'█'.repeat(full)}{'░'.repeat(BAR - full)}</Text> {String(w.percent).padStart(3)}%  resets {w.resetsAt - Date.now() > DAY_MS ? dateTime(w.resetsAt) : clock(w.resetsAt)}</Text>;
}

function TaskHead({ task: t }: { task: Task }) {
  if (t.note) return <Text color={C.text} wrap="truncate-end">· {t.name}</Text>;
  const running = t.ms === undefined;
  return (
    <Text color={running ? C.text : C.dim} wrap="truncate-end">
      <Text bold={running}>{running ? SIGN.now : t.ok ? SIGN.done : '✗'} {t.name}</Text>  {time(t.ms ?? Date.now() - t.started)}{t.summary && `  ${t.summary}`}{running && t.context && `  ${t.context} tokens in context`}
    </Text>
  );
}

function EntryText({ entry: e }: { entry: Entry }) {
  const main = e.kind === 'tool' || e.kind === 'text';
  return <Box paddingLeft={main ? 2 : 4}><Text color={main ? C.text : C.dim} bold={e.kind === 'tool'}>{e.text}</Text></Box>;
}

// Below this many rows the activity and the questions get the room of the phases and the limits.
const SHORT = 16;
// Rows of the run screen that are not the activity: title, rules, phases, limits and keys.
const FIXED_ROWS = 14;

function Activity({ view }: { view: View }) {
  const { rows } = useWindowSize();
  const running = view.tasks.filter((t) => t.ms === undefined);
  const share = Math.max(1, Math.min(8, Math.floor((rows - FIXED_ROWS) / (running.length || 1)) - 2));
  return (
    <>
      {view.wait && <Problem text={`${view.wait.why}. Waiting until ${clock(view.wait.at)}, ${left(Math.max(0, view.wait.at - Date.now()))} left. Then the same step continues.`} />}
      {running.map((t) => (
        <Box key={t.started + t.name} flexDirection="column" flexShrink={0} marginBottom={1}>
          <TaskHead task={t} />
          {t.entries.filter((e) => e.kind === 'tool').slice(-share).map((e, i) => <Dim key={i}>  {e.text}</Dim>)}
          {t.thinking && <Dim>  thinking…</Dim>}
        </Box>
      ))}
      {view.tasks.filter((t) => t.ms !== undefined).reverse().map((t, i) => <Box key={i} flexShrink={0}><TaskHead task={t} /></Box>)}
    </>
  );
}

function Everything({ view }: { view: View }) {
  const running = view.tasks.filter((t) => t.ms === undefined);
  const shown = running.length ? running : view.tasks.filter((t) => !t.note).slice(-1);
  return (
    <Scroll follow>
      {shown.map((t) => (
        <Box key={t.started + t.name} flexDirection="column" flexShrink={0}>
          <TaskHead task={t} />
          {t.entries.map((e, i) => <EntryText key={i} entry={e} />)}
          {t.thinking && t.ms === undefined && <Dim>  thinking…</Dim>}
        </Box>
      ))}
    </Scroll>
  );
}

const promptKeys = (p: Prompt) => (p.long ? 'enter new line  ctrl+d send  esc back from an empty field' : p.list ? '↑↓ move  space on/off  a all  enter go on  esc stop' : '↑↓ or its key picks  enter sends  pgup/pgdn scroll');

function Run({ view, branch, onHelp }: { view: View; branch: string; onHelp(): void }) {
  // The clock and the running times.
  useAnimation({ interval: 1000 });
  const [verbose, setVerbose] = useState(false);
  const [prompt] = view.prompts;
  const short = useWindowSize().rows < SHORT;
  useInput(
    (input) => {
      if (input === 'p') view.togglePause();
      if (input === 'v') setVerbose(!verbose);
      if (input === 'w') void view.toggleAway();
      if (input === 'm') void view.remember();
      if (input === '?') onHelp();
    },
    { isActive: !prompt },
  );
  const { state } = view;
  const limits = view.limits();
  const steps = state && progress(state);
  const keys = prompt
    ? promptKeys(prompt)
    : `${view.pausing ? 'pausing after this step  [p] go on' : '[p] pause'}  ${view.away ? 'you are away  [w] back' : '[w] away'}  [m] remember  [v] ${verbose ? 'less' : 'verbose'}  [?] help`;
  return (
    <Screen title={branch} right={[clock(Date.now()), state && costText(state)].filter(Boolean).join('  ')} keys={keys}>
      {state && !(short && prompt) && (
        <Box flexDirection="column" flexShrink={0} marginBottom={short ? 0 : 1}>
          <Box flexWrap="wrap" columnGap={3}>
            {phases(state).filter((p) => !short || p.mark === 'now').map((p) => <Box key={p.label} flexShrink={0}><Text bold={p.mark === 'now'} color={p.mark === 'now' ? C.text : C.dim}>{SIGN[p.mark]} {p.label}</Text></Box>)}
          </Box>
          {steps!.remaining > 0 && !['compare', 'late', 'change', 'step'].includes(state.planning?.job ?? '') && <Dim>  {state.planning ? '' : `round ${roundIn(state)}${state.phase === 'tools' ? '' : ` of ${state.maxRounds}`}, `}step {steps!.done + 1}, at least {Math.max(0, steps!.remaining - 1)} left</Dim>}
        </Box>
      )}
      <Box flexDirection="column" flexGrow={1} flexBasis={0} overflow="hidden">
        {prompt ? (prompt.long ? <LongText key={prompt.id} prompt={prompt} /> : prompt.list ? <PickList key={prompt.id} prompt={prompt} /> : <Question key={prompt.id} prompt={prompt} />) : verbose ? <Everything view={view} /> : <Activity view={view} />}
      </Box>
      {!short && (
        <Box flexDirection="column" flexShrink={0} gap={1}>
          <Limit name="5h limit" window={limits.fiveHour} />
          <Limit name="week" window={limits.weekly} />
        </Box>
      )}
    </Screen>
  );
}

const TITLES: Record<Page, string> = { report: 'report', config: 'config', help: 'help' };

function TextPage({ title, text, onBack, action }: { title: string; text: TextLine[]; onBack(): void; action?: { key: string; label: string; run(): void } }) {
  useInput((input, key) => {
    if (key.escape || input === 'q') onBack();
    if (action && input === action.key) action.run();
  });
  return <Screen title={title} keys={`↑↓ pgup pgdn scroll${action ? `  ${action.key} ${action.label}` : ''}  esc back`}><Scroll><Lines lines={text} /></Scroll></Screen>;
}

export type AppProps = {
  first: Context;
  // The plan from the command line opens the settings at once.
  plan?: string;
  load(): Promise<Context>;
  // None of these rejects: an error is an outcome too.
  start(context: Context, choice: Choice, ui: Ui): Promise<Outcome>;
  // A new plan, or an unfinished one by its branch.
  startPlan(context: Context, job: PlanJob | string, ui: Ui): Promise<Outcome>;
  startAnswer(context: Context, id: string, ui: FullUi): Promise<Outcome>;
  // A new project, or without a choice the one that was interrupted.
  startProject(context: Context, choice: ProjectChoice | null, ui: FullUi): Promise<Outcome>;
  // A change of the idea, new or interrupted, and one step after the documents on its own.
  startIdea(context: Context, ui: FullUi): Promise<Outcome>;
  startStep(context: Context, step: Step, ui: FullUi): Promise<Outcome>;
  // After a first version: the skipped steps on this branch, and what the product gets next.
  startFinish(context: Context, ui: Ui): Promise<Outcome>;
  startMvp(context: Context, ui: FullUi): Promise<Outcome>;
  // What `answer later` does from now on; empty asks every time.
  setLater(context: Context, way: Way | ''): void;
};

export function App({ first, plan, load, start, startPlan, startAnswer, startProject, startIdea, startStep, startFinish, startMvp, setLater }: AppProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [context, setContext] = useState(first);
  const [where, setWhere] = useState<Where>(plan && !first.project.problem ? 'setup' : 'home');
  const [choice, setChoice] = useState(() => firstChoice(first, undefined, plan));
  const [planChoice, setPlanChoice] = useState(() => firstPlan(first));
  const [projectChoice, setProjectChoice] = useState(() => firstProject(first));
  const [view, setView] = useState<View>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [help, setHelp] = useState(false);
  const [look, setLook] = useState('');
  useSyncExternalStore(view?.subscribe ?? (() => () => {}), view?.version ?? (() => 0));
  // A question never waits behind the help.
  const helpOpen = help && !view?.prompts.length;

  useInput((input, key) => {
    if (key.ctrl && input === 'c') exit();
    // The run and the memory have their own, because an answer can contain it.
    if (input === '?' && where !== 'run' && where !== 'memory') setHelp(true);
  });

  async function begin(job: (ui: FullUi) => Promise<Outcome>, away?: Way) {
    const { view: v, ui } = runView(away);
    setView(v);
    setWhere('run');
    const result = await job(ui);
    setOutcome(result);
    // A project that cannot be read again keeps what was read before.
    const next = await load().catch(() => context);
    setContext(next);
    setHelp(false);
    setView(undefined);
    // A plan that is ready goes straight to the settings of its debate.
    if (result.plan && !next.project.problem) setChoice(firstChoice(next, false, result.plan));
    setWhere(result.plan && !next.project.problem ? 'setup' : 'report');
  }

  function go(to: Pick) {
    if (to === 'quit') return exit();
    if (to.startsWith('continue ')) return void begin((ui) => startPlan(context, to.slice('continue '.length), ui));
    if (to === 'go on') return void begin((ui) => startProject(context, null, ui));
    if (to === 'idea') return void begin((ui) => startIdea(context, ui));
    if (to === 'finish') return void begin((ui) => startFinish(context, ui));
    if (to === 'mvp') return void begin((ui) => startMvp(context, ui));
    if (to.startsWith('step ')) return void begin((ui) => startStep(context, to.slice('step '.length) as Step, ui));
    if (to === 'plan') setPlanChoice(firstPlan(context));
    if (to === 'resume' || to === 'new') {
      setChoice(firstChoice(context, to === 'resume'));
      return setWhere('setup');
    }
    setWhere(to as Where);
  }

  async function nextLater() {
    const ways: (Way | '')[] = ['', 'recommendation', 'leave-out'];
    setLater(context, ways[(ways.indexOf(context.project.cfg.questions.later as Way | '') + 1) % ways.length]);
    setContext(await load().catch(() => context));
  }

  const { project } = context;
  const point = where === 'guide' ? openPoints(project).find((p) => p.branch === look) : undefined;
  const page = (name: Page): TextLine[] => {
    if (name === 'help') return markdownLines(HELP);
    if (name === 'config') return configText(project).split('\n').map((text) => (text.startsWith('## ') ? { text: text.slice(3), bold: true } : { text }));
    const result = outcome?.text.split('\n').map((text, i) => ({ text, bold: i === 0 })) ?? [];
    return outcome && !outcome.report ? result : [...result, { text: '' }, ...markdownLines(reportText(project))];
  };

  return (
    <Box flexDirection="column" width={columns} height={rows} overflow="hidden" backgroundColor={C.page} paddingX={1}>
      {helpOpen ? <TextPage title={TITLES.help} text={page('help')} onBack={() => setHelp(false)} />
        : where === 'home' ? <Home project={project} showCost={firstChoice(context).showCost} go={go} />
        : where === 'setup' ? (
          <Settings
            title={`${project.branch}  settings`} keys="↑↓ move  ←→ change  tab model/effort  enter start  esc back"
            all={lines(context, choice)} hints={hints(context, choice)} ready={(choice.resume || !!choice.plan) && !waitsFor(context, choice).length}
            onChange={(field, by) => setChoice(change(context, choice, field, by))}
            onStart={() => void begin((ui) => start(context, choice, ui), choice.away || undefined)} onBack={() => setWhere('home')}
          />
        )
        : where === 'plan' ? (
          <Settings
            title="new plan" keys="↑↓ move  ←→ change  tab model/effort  enter start  esc back"
            all={planLines(context, planChoice)} hints={planHints(context, planChoice)} ready={!planHeld(context, planChoice).length}
            onChange={(field, by) => setPlanChoice(changePlan(context, planChoice, field, by))}
            onStart={() => void begin((ui) => startPlan(context, planJob(context, planChoice), ui))} onBack={() => setWhere('home')}
          />
        )
        : where === 'project' ? (
          <Settings
            title="new project" keys="↑↓ move  ←→ change  tab model/effort  enter start  esc back"
            all={projectLines(projectChoice)} hints={projectHints(projectChoice)} ready
            onChange={(field, by) => setProjectChoice(changeProject(context, projectChoice, field, by))}
            onStart={() => void begin((ui) => startProject(context, projectChoice, ui))} onBack={() => setWhere('home')}
          />
        )
        : where === 'questions' ? <Questions project={project} onPick={(id) => void begin((ui) => startAnswer(context, id, ui))} onBack={() => setWhere('home')} />
        : where === 'looks' ? <Looks project={project} onPick={(branch) => (setLook(branch), setWhere('guide'))} onBack={() => setWhere('home')} />
        : where === 'guide' ? <TextPage title="code to look at" text={markdownLines(point ? guideText(point) : '')} onBack={() => setWhere('looks')} action={{ key: 'r', label: 'I have looked', run: () => (markReviewed(project, look), setWhere('home')) }} />
        : where === 'memory' ? <Notes root={project.root} onHelp={() => setHelp(true)} onBack={() => setWhere('home')} />
        : where === 'run' ? <Run view={view!} branch={view!.state?.planning?.documents ? 'project' : view!.state?.branch || project.branch || 'project'} onHelp={() => setHelp(true)} />
        : <TextPage key={where} title={TITLES[where]} text={page(where)} onBack={() => (setOutcome(undefined), setWhere('home'))} action={where === 'config' ? { key: 'l', label: 'answer later', run: () => void nextLater() } : undefined} />}
    </Box>
  );
}

const sh = promisify(execFile);

// Every markdown file of the project with the sections a plan needs, the newest first.
export async function findPlans(p: Project): Promise<Plan[]> {
  const { stdout } = await sh('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], { cwd: p.root, maxBuffer: 64 << 20 });
  const found = await Promise.all(
    [...new Set(stdout.split('\0').filter(Boolean))].map(async (path) => {
      try {
        const text = await readFile(join(p.root, path), 'utf8');
        parsePlan(text, p.cfg.plan);
        return [{ path, text, at: (await stat(join(p.root, path))).mtimeMs }];
      } catch {
        // not a plan, or deleted
        return [];
      }
    }),
  );
  return found.flat().sort((a, b) => b.at - a.at).map(({ path, text }) => ({ path, text }));
}

// Returns the exit code: of the last debate, or 0 without one; 1 when it cannot start.
export async function app(argv: string[] | null, pluginRoot: string): Promise<number> {
  const cli = argv ? readCli(argv) : undefined;
  if (typeof cli === 'number') return cli;
  const flags = { profile: cli?.profile, effort: cli?.effort, securityEffort: cli?.securityEffort };
  let given: Plan | undefined;
  const load = async (): Promise<Context> => {
    const project = await openProject();
    const plans = project.git ? await findPlans(project) : [];
    return { project, flags, plans: given ? [given, ...plans.filter((p) => p.path !== given!.path)] : plans };
  };

  let first: Context;
  try {
    first = await load();
    const { project } = first;
    const unknown = unknownProfile(project.cfg, flags.profile ?? project.cfg.debate.profile);
    if (unknown) throw new Error(unknown);
    if (cli) {
      const path = resolve(process.cwd(), cli.plan);
      given = { path: relative(project.root, path), text: await readFile(path, 'utf8') };
      parsePlan(given.text, project.cfg.plan);
      first = await load();
    }
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }

  let last: Outcome | undefined;
  let running = false;
  async function job(run: () => Promise<Outcome>): Promise<Outcome> {
    running = true;
    try {
      last = await run();
    } catch (e) {
      last = { code: 1, text: `It stopped with an error: ${(e as Error).message}\nEverything up to the last finished step is saved.` };
    }
    running = false;
    return last;
  }
  const options = ({ keepAwake, showCost }: Choice) => ({ pluginRoot, keepAwake, showCost, effort: flags.effort, securityEffort: flags.securityEffort });
  // The effort of the command line is for a debate; planning has its own on the screen.
  const planning = (c: Context) => ({ pluginRoot, keepAwake: c.project.cfg.debate.keepAwake, showCost: firstChoice(c).showCost });
  const jobs: Omit<AppProps, 'first' | 'plan' | 'load'> = {
    start: (c, choice, ui) =>
      job(() => {
        remember(c, choice);
        return run(c.project, toState(c, choice, pluginRoot), options(choice), ui);
      }),
    startPlan: (c, what, ui) => job(() => (typeof what === 'string' ? continuePlan(c.project, what, planning(c), ui) : newPlan(c.project, what, planning(c), ui))),
    startAnswer: (c, id, ui) => job(() => (c.project.open.find((e) => e.id === id)?.branch === PROJECT ? answerInDocuments : answerQuestion)(c.project, id, planning(c), ui)),
    startProject: (c, choice, ui) => job(() => startProject(c.project, choice, planning(c), ui)),
    startIdea: (c, ui) => job(() => changeIdea(c.project, planning(c), ui)),
    startFinish: (c, ui) => job(() => finishReview(c.project, planning(c), ui)),
    startMvp: (c, ui) => job(() => continueMvp(c.project, planning(c), ui)),
    startStep: (c, step, ui) => job(() => projectStep(c.project, step, planning(c), ui)),
    setLater: (c, later) => void mergeConfig(c.project.root, { questions: { later } }),
  };

  const ink = render(<App first={first} plan={given?.path} load={load} {...jobs} />, { alternateScreen: true, interactive: true, exitOnCtrlC: false });
  // An error is printed only after the screen is given back, or it would disappear with it.
  let crash: unknown;
  process.once('uncaughtException', (e) => {
    crash = e;
    ink.unmount();
  });
  await ink.waitUntilExit().catch((e: unknown) => (crash = e));
  if (crash) console.error(crash);
  // In raw mode ctrl+c is only a key, so the agents and checks still running get the signal it would have sent.
  // shortcut: on Windows this ends only devloop itself, the agents need their own stop when Windows is supported.
  if (running) {
    if (!crash) console.log('Stopped. The finished steps are saved; start devloop again to resume the debate or continue the plan.');
    process.kill(0, 'SIGINT');
    return 130;
  }
  if (crash) return 1;
  if (last?.text) console.log(last.text);
  return last?.code ?? 0;
}
