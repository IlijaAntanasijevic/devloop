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
import { progress, totalCost } from '../debate/loop.ts';
import { openProject, readCli, run, unknownProfile } from '../debate/main.ts';
import type { Outcome, Project, Ui } from '../debate/main.ts';
import { parsePlan } from '../debate/plan.ts';
import { time } from '../debate/stats.ts';
import { left } from '../debate/terminal.ts';
import type { Window } from '../debate/types.ts';
import { HELP, configText, markdownLines, memoryText, reportText } from './pages.ts';
import type { TextLine } from './pages.ts';
import { change, firstChoice, hints, lines, remember, resumable, savedText, toState } from './setup.ts';
import type { Choice, Context, Plan } from './setup.ts';
import { C, Dim, Lines, Menu, Question, Screen, Scroll } from './ui.tsx';
import { phases, runView } from './view.ts';
import type { Entry, Task, View } from './view.ts';

type Page = 'report' | 'memory' | 'config' | 'help';
type Where = 'home' | 'setup' | 'run' | Page;

const Problem = ({ text }: { text: string }) => <Box flexShrink={0} marginBottom={1} paddingX={1} backgroundColor={C.turn}><Text color={C.onTurn}>! {text}</Text></Box>;

function Home({ project, go }: { project: Project; go(to: Where | 'resume' | 'new' | 'quit'): void }) {
  const saved = resumable(project);
  const active = saved && saved.phase !== 'done';
  const start = project.problem
    ? []
    : [
        ...(active ? [{ id: 'resume' as const, label: 'Resume the debate', detail: savedText(saved) }] : []),
        { id: 'new' as const, label: 'New debate', detail: active ? 'replaces the saved one' : undefined },
      ];
  useInput((input) => input === 'q' && go('quit'));
  return (
    <Screen title={project.branch || 'no branch'} keys="↑↓ move  enter open  ? help  q quit">
      <Menu
        onPick={go}
        items={[
          ...start,
          ...(existsSync(join(project.dir, 'report.md')) ? [{ id: 'report' as const, label: 'Last report' }] : []),
          { id: 'memory', label: 'Memory' },
          { id: 'config', label: 'Config' },
          { id: 'help', label: 'Help' },
          { id: 'quit', label: 'Quit' },
        ]}
      >
        {project.problem && <Problem text={project.problem} />}
      </Menu>
    </Screen>
  );
}

const LABEL_WIDTH = 30;
const VALUE_WIDTH = 11;

function Setup({ context, choice, setChoice, onStart, onBack }: { context: Context; choice: Choice; setChoice(c: Choice): void; onStart(): void; onBack(): void }) {
  const [row, setRow] = useState(0);
  const [col, setCol] = useState(0);
  const { columns } = useWindowSize();
  const chosen = useRef<DOMElement>(null);
  const all = lines(context, choice);
  const at = Math.min(row, all.length - 1);
  const field = all[at].fields[Math.min(col, all[at].fields.length - 1)];
  const ready = choice.resume || choice.plan;
  useInput((_, key) => {
    if (key.escape) onBack();
    if (key.upArrow) setRow((at + all.length - 1) % all.length);
    if (key.downArrow) setRow((at + 1) % all.length);
    if (key.tab) setCol(1 - col);
    if (key.leftArrow) setChoice(change(context, choice, field.field, -1));
    if (key.rightArrow) setChoice(change(context, choice, field.field, 1));
    // The first enter goes to the start line and the second one starts, because a start spends money.
    if (key.return && field.field !== 'start') setRow(all.length - 1);
    else if (key.return && ready) onStart();
  });
  return (
    <Screen title={`${context.project.branch}  settings`} keys="↑↓ move  ←→ change  tab model/effort  enter start  esc back">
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
        {hints(context, choice).map((h) => <Text key={h} color={C.text}>! {h}</Text>)}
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
      if (input === '?') onHelp();
    },
    { isActive: !prompt },
  );
  const { state } = view;
  const limits = view.limits();
  const steps = state && progress(state);
  const keys = prompt
    ? '↑↓ or its key picks  enter sends  pgup/pgdn scroll'
    : `${view.pausing ? 'pausing after this step  [p] go on' : '[p] pause'}  [v] ${verbose ? 'less' : 'verbose'}  [?] help`;
  return (
    <Screen title={branch} right={`${clock(Date.now())}  $${(state ? totalCost(state) : 0).toFixed(2)}`} keys={keys}>
      {state && !(short && prompt) && (
        <Box flexDirection="column" flexShrink={0} marginBottom={short ? 0 : 1}>
          <Box flexWrap="wrap" columnGap={3}>
            {phases(state).filter((p) => !short || p.mark === 'now').map((p) => <Box key={p.label} flexShrink={0}><Text bold={p.mark === 'now'} color={p.mark === 'now' ? C.text : C.dim}>{SIGN[p.mark]} {p.label}</Text></Box>)}
          </Box>
          <Dim>  round {state.round}{state.phase === 'tools' ? '' : ` of ${state.maxRounds}`}, step {steps!.done + 1}, at least {Math.max(0, steps!.remaining - 1)} left</Dim>
        </Box>
      )}
      <Box flexDirection="column" flexGrow={1} flexBasis={0} overflow="hidden">
        {prompt ? <Question key={prompt.id} prompt={prompt} /> : verbose ? <Everything view={view} /> : <Activity view={view} />}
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

const TITLES: Record<Page, string> = { report: 'report', memory: 'memory', config: 'config', help: 'help' };

function TextPage({ title, text, onBack }: { title: string; text: TextLine[]; onBack(): void }) {
  useInput((input, key) => (key.escape || input === 'q') && onBack());
  return <Screen title={title} keys="↑↓ pgup pgdn scroll  esc back"><Scroll><Lines lines={text} /></Scroll></Screen>;
}

export type AppProps = {
  first: Context;
  // The plan from the command line opens the settings at once.
  plan?: string;
  load(): Promise<Context>;
  // Never rejects: an error is an outcome too.
  start(context: Context, choice: Choice, ui: Ui): Promise<Outcome>;
};

export function App({ first, plan, load, start }: AppProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [context, setContext] = useState(first);
  const [where, setWhere] = useState<Where>(plan && !first.project.problem ? 'setup' : 'home');
  const [choice, setChoice] = useState(() => firstChoice(first, undefined, plan));
  const [view, setView] = useState<View>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [help, setHelp] = useState(false);
  useSyncExternalStore(view?.subscribe ?? (() => () => {}), view?.version ?? (() => 0));
  // A question never waits behind the help.
  const helpOpen = help && !view?.prompts.length;

  useInput((input, key) => {
    if (key.ctrl && input === 'c') exit();
    // The run screen has its own, because an answer can contain it.
    if (input === '?' && where !== 'run') setHelp(true);
  });

  async function begin() {
    const { view: v, ui } = runView();
    setView(v);
    setWhere('run');
    setOutcome(await start(context, choice, ui));
    // A project that cannot be read again keeps what was read before.
    setContext(await load().catch(() => context));
    setHelp(false);
    setView(undefined);
    setWhere('report');
  }

  function go(to: Where | 'resume' | 'new' | 'quit') {
    if (to === 'quit') return exit();
    if (to !== 'resume' && to !== 'new') return setWhere(to);
    setChoice(firstChoice(context, to === 'resume'));
    setWhere('setup');
  }

  const { project } = context;
  const page = (name: Page): TextLine[] => {
    if (name === 'help') return markdownLines(HELP);
    if (name === 'memory') return markdownLines(memoryText(project));
    if (name === 'config') return configText(project).split('\n').map((text) => (text.startsWith('## ') ? { text: text.slice(3), bold: true } : { text }));
    return [...(outcome ? outcome.text.split('\n').map((text, i) => ({ text, bold: i === 0 })) : []), { text: '' }, ...markdownLines(reportText(project))];
  };

  return (
    <Box flexDirection="column" width={columns} height={rows} overflow="hidden" backgroundColor={C.page} paddingX={1}>
      {helpOpen ? <TextPage title={TITLES.help} text={page('help')} onBack={() => setHelp(false)} />
        : where === 'home' ? <Home project={project} go={go} />
        : where === 'setup' ? <Setup context={context} choice={choice} setChoice={setChoice} onStart={begin} onBack={() => setWhere('home')} />
        : where === 'run' ? <Run view={view!} branch={project.branch} onHelp={() => setHelp(true)} />
        : <TextPage key={where} title={TITLES[where]} text={page(where)} onBack={() => setWhere('home')} />}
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
    const plans = await findPlans(project);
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
  async function start(context: Context, choice: Choice, ui: Ui): Promise<Outcome> {
    running = true;
    try {
      remember(context, choice);
      last = await run(context.project, toState(context, choice, pluginRoot), { pluginRoot, keepAwake: choice.keepAwake, effort: flags.effort, securityEffort: flags.securityEffort }, ui);
    } catch (e) {
      last = { code: 1, text: `The debate stopped with an error: ${(e as Error).message}\nEverything up to the last finished step is saved.` };
    }
    running = false;
    return last;
  }

  const ink = render(<App first={first} plan={given?.path} load={load} start={start} />, { alternateScreen: true, interactive: true, exitOnCtrlC: false });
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
    if (!crash) console.log('Stopped. The finished steps are saved; start devloop again and choose resume.');
    process.kill(0, 'SIGINT');
    return 130;
  }
  if (crash) return 1;
  if (last?.text) console.log(last.text);
  return last?.code ?? 0;
}
