import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IMPLEMENTER_GIT_DENY } from '../hooks/git-guard.mjs';
import type { Effort } from './args.ts';
import { eventReader } from './events.ts';
import type { CliResult, Listener } from './events.ts';
import { isLimitText } from './limits.ts';
import { AgentError } from './types.ts';
import type { AgentCall, AgentReply, RunStats, Source } from './types.ts';

export const PLUGIN = 'devloop';

// Git commands the implementer may not run: the owner commits and owns the branch.
// Prefix rules miss forms like `git -C . commit`; the plugin's git-guard hook catches those.
// No AskUserQuestion: under -p nobody answers it, so questions go through the JSON `questions` field.
export const IMPLEMENTER_DENY = IMPLEMENTER_GIT_DENY.map((g) => `Bash(git ${g} *)`).concat('Bash(gh *)', 'AskUserQuestion');

// Light start: every tool an agent does not need is tokens in each of its calls.
const READ = ['Read', 'Grep', 'Glob'];
const TOOLS = {
  implementer: [...READ, 'Edit', 'Write', 'Bash'],
  // /security-review hands its search and its false-positive check to subagents.
  command: [...READ, 'Bash', 'Agent'],
  // The only agent on the internet, so it cannot read files.
  researcher: ['WebSearch', 'WebFetch'],
};
// These two start in an empty folder: one is on the internet, and the other may see nothing but the owner's answers.
const OUTSIDE = ['researcher', 'note-taker'];

// A path in a permission rule is a gitignore pattern, and `//` starts an absolute one.
const literal = (path: string) => path.replace(/[[\]*?]/g, '\\$&');
const inside = (part: string) => (part.endsWith('/**') ? `${literal(part.slice(0, -3))}/**` : literal(part));
const readRules = (sources: Source[]) => sources.flatMap(({ path, parts }) => (parts ? parts.map((x) => `Read(/${literal(path)}/${inside(x)})`) : [`Read(/${literal(path)})`]));
// Of what the owner gave, never the secrets that lie next to the code.
const SECRETS = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx'];
const secretRules = (sources: Source[]) => sources.flatMap(({ path, parts }) => (parts ? SECRETS.map((s) => `Read(/${literal(path)}/**/${s})`) : []));

// Read-only git for the bundled /code-review and /security-review.
const COMMAND_ALLOW = [...READ, 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git status *)', 'Bash(git show *)'];

// `effortAll` (--effort) replaces the profile's effort for every agent; `securityEffort` (--security-effort) wins over both for the security passes.
// `signal` ends the calls still running when the debate is over.
export type CliOptions = { pluginDir: string; effortAll?: Effort; securityEffort?: Effort; signal?: AbortSignal };

// Both security passes: the reviewer agent and the bundled command.
const isSecurity = (req: AgentCall) => req.name === 'reviewer-security' || req.name === '/security-review';

export const effortOf = (req: AgentCall, o: CliOptions): string => (isSecurity(req) ? o.securityEffort : undefined) ?? o.effortAll ?? req.effort;

export function cliArgs(req: AgentCall, o: CliOptions): string[] {
  // Project settings only, so the owner's personal plugins and hooks stay out of the agents; this plugin comes in through --plugin-dir.
  // --strict-mcp-config without a config: no personal connections either.
  // Model and effort go on the command line: `effort` in agent frontmatter does not apply under `--agent`, and `--model` overrides the frontmatter model.
  const args = ['-p', '--setting-sources', 'project', '--strict-mcp-config', '--plugin-dir', o.pluginDir, '--output-format', 'stream-json', '--verbose', '--model', req.model, '--effort', effortOf(req, o)];
  args.push(...(req.resume ? ['--resume', req.sessionId] : ['--session-id', req.sessionId]));
  if (req.schema) args.push('--json-schema', JSON.stringify(req.schema));
  // The system prompt reaches a slash command too. Claude keeps the one a session began with, so a resumed session gets changed notes in its prompt (project.ts).
  if (req.notes) args.push('--append-system-prompt', req.notes);
  if (req.agent === 'command') {
    args.push('--tools', TOOLS.command.join(','), '--permission-mode', 'dontAsk', '--allowedTools', ...COMMAND_ALLOW);
  } else {
    args.push('--agent', `${PLUGIN}:${req.agent}`);
    if (req.agent === 'implementer' && !req.readOnly) {
      args.push('--tools', TOOLS.implementer.join(','), '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', '--disallowedTools', ...IMPLEMENTER_DENY);
    } else if (req.agent === 'researcher') {
      args.push('--tools', TOOLS.researcher.join(','), '--permission-mode', 'dontAsk', '--allowedTools', ...TOOLS.researcher);
    } else if (req.agent === 'note-taker') {
      args.push('--tools', '', '--permission-mode', 'dontAsk');
    } else {
      // The same tools as in the agent's frontmatter, and the implementer before the debate; nothing else is approved.
      args.push('--tools', READ.join(','), '--permission-mode', 'dontAsk');
      if (req.sources?.length) args.push('--allowedTools', ...readRules(req.sources));
      if (req.sources?.some((s) => s.parts)) args.push('--disallowedTools', ...secretRules(req.sources));
    }
  }
  return args;
}

type Run = ReturnType<ReturnType<typeof eventReader>['end']> & { exitCode: number | null; effort: string };

// Turns the events of a run into a reply; anything short of a usable answer is an AgentError.
export function parseReply({ result: r, sessionStarted, noise, context, exitCode, effort }: Run, wantsJson: boolean): AgentReply {
  type ModelUsage = NonNullable<CliResult['modelUsage']>[string];
  const sum = (of: (m: ModelUsage) => number | undefined) => Object.values(r?.modelUsage ?? {}).reduce((n, m) => n + (of(m) ?? 0), 0);
  const run: RunStats = {
    ms: r?.duration_ms ?? 0,
    effort,
    // Not `usage`: it leaves out subagents, which do most of the work of /code-review.
    tokens: {
      input: sum((m) => m.inputTokens),
      cacheRead: sum((m) => m.cacheReadInputTokens),
      cacheWrite: sum((m) => m.cacheCreationInputTokens),
      output: sum((m) => m.outputTokens),
    },
    context,
  };
  const fail = (msg: string, limit = false) => {
    const e = new AgentError(msg);
    e.sessionStarted = sessionStarted;
    e.costUsd = r?.total_cost_usd ?? 0;
    e.limit = limit;
    e.run = run;
    return e;
  };
  if (!r) throw fail(`the output has no result event (exit ${exitCode}); if this repeats, this version of claude may not be supported: ${noise.slice(0, 300)}`, isLimitText(noise));
  if (exitCode !== 0 || r.is_error || r.subtype !== 'success') {
    const text = (r.errors ?? [r.result ?? '']).join('; ');
    throw fail(`${r.is_error && r.subtype === 'success' ? 'error' : (r.subtype ?? 'error')}: ${text.slice(0, 300)}`, isLimitText(text));
  }
  if (wantsJson && r.structured_output === undefined) throw fail('no structured_output');
  return { output: r.structured_output, text: r.result ?? '', costUsd: r.total_cost_usd ?? 0, run };
}

// An empty folder, so that not even a CLAUDE.md tells the agent what the project is about. The same one for a session, or it could not be resumed.
function outside(sessionId: string): string {
  const dir = join(tmpdir(), `devloop-${sessionId}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function callClaude(root: string, o: CliOptions, on: (name: string) => Listener) {
  return (req: AgentCall): Promise<AgentReply> =>
    new Promise((resolve, reject) => {
      // The prompt goes through stdin: skills and diff are too long for an argument.
      const listener = on(req.name);
      const child = spawn('claude', cliArgs(req, o), { cwd: OUTSIDE.includes(req.agent) ? outside(req.sessionId) : root, signal: o.signal, stdio: ['pipe', 'pipe', listener.stderr ? 'pipe' : 'inherit'] });
      const events = eventReader(root, listener);
      child.stderr?.setEncoding('utf8').on('data', (d: string) => listener.stderr!(d));
      child.stdout!.setEncoding('utf8').on('data', (d: string) => events.feed(d));
      child.on('error', reject);
      child.on('close', (exitCode) => {
        try {
          resolve(parseReply({ ...events.end(), exitCode, effort: effortOf(req, o) }, !!req.schema));
        } catch (e) {
          reject(e);
        }
      });
      // A claude that ends before it reads the prompt is reported by its exit code.
      child.stdin!.on('error', () => {});
      child.stdin!.end(req.prompt);
    });
}
