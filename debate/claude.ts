import { spawn } from 'node:child_process';
import { IMPLEMENTER_GIT_DENY } from '../hooks/git-guard.mjs';
import type { Effort } from './args.ts';
import { AgentError } from './types.ts';
import type { AgentCall, AgentReply } from './types.ts';

export const PLUGIN = 'devloop';

// Git commands the implementer may not run: the owner commits and owns the branch.
// Prefix rules miss forms like `git -C . commit`; the plugin's git-guard hook catches those.
// No AskUserQuestion: under -p nobody answers it, so questions go through the JSON `questions` field.
export const IMPLEMENTER_DENY = IMPLEMENTER_GIT_DENY.map((g) => `Bash(git ${g} *)`).concat('Bash(gh *)', 'AskUserQuestion');

// Read-only git for the bundled /code-review and /security-review.
const COMMAND_ALLOW = ['Read', 'Grep', 'Glob', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git status *)', 'Bash(git show *)'];

// debate.model and debate.effort from the config. Both go on the command line:
// `effort` in agent frontmatter does not apply under `--agent`, and `--model` overrides the frontmatter model.
// `effortAll` (--effort) replaces the table for every agent; `securityEffort` (--security-effort) wins over both for the security passes.
export type CliOptions = { pluginDir: string; model: string; effort: Record<AgentCall['agent'], string>; effortAll?: Effort; securityEffort?: Effort };

// Both security passes: the reviewer agent and the bundled command (prompt as sent by loop.ts).
const isSecurity = (req: AgentCall) => req.agent === 'reviewer-security' || (req.agent === 'command' && req.prompt === '/security-review');

export function cliArgs(req: AgentCall, o: CliOptions): string[] {
  const effort = (isSecurity(req) ? o.securityEffort : undefined) ?? o.effortAll ?? o.effort[req.agent];
  // Project settings only, so the owner's personal plugins and hooks stay out of the agents; this plugin comes in through --plugin-dir.
  const args = ['-p', '--setting-sources', 'project', '--plugin-dir', o.pluginDir, '--output-format', 'json', '--model', o.model, '--effort', effort];
  args.push(...(req.resume ? ['--resume', req.sessionId] : ['--session-id', req.sessionId]));
  if (req.schema) args.push('--json-schema', JSON.stringify(req.schema));
  if (req.agent === 'command') {
    args.push('--permission-mode', 'dontAsk', '--allowedTools', ...COMMAND_ALLOW);
  } else {
    args.push('--agent', `${PLUGIN}:${req.agent}`);
    if (req.agent === 'implementer') {
      args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', '--disallowedTools', ...IMPLEMENTER_DENY);
    } else {
      // Tools come from the agent's frontmatter (Read, Grep, Glob, StructuredOutput); nothing else is approved.
      args.push('--permission-mode', 'dontAsk');
    }
  }
  return args;
}

type CliResult = {
  is_error?: boolean;
  subtype?: string;
  session_id?: string;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  errors?: string[];
};

// Turns the CLI's JSON into a reply; anything short of a usable answer is an AgentError.
export function parseReply(stdout: string, exitCode: number | null, wantsJson: boolean): AgentReply {
  let r: CliResult;
  try {
    r = JSON.parse(stdout);
  } catch {
    throw new AgentError(`the output is not JSON (exit ${exitCode}): ${stdout.slice(0, 300)}`);
  }
  const fail = (msg: string) => {
    const e = new AgentError(msg);
    e.sessionStarted = !!r.session_id;
    e.costUsd = r.total_cost_usd ?? 0;
    return e;
  };
  if (exitCode !== 0 || r.is_error || r.subtype !== 'success') throw fail(`${r.subtype ?? 'error'}: ${(r.errors ?? [r.result ?? '']).join('; ').slice(0, 300)}`);
  if (wantsJson && r.structured_output === undefined) throw fail('no structured_output');
  return { output: r.structured_output, text: r.result ?? '', costUsd: r.total_cost_usd ?? 0 };
}

export function callClaude(root: string, o: CliOptions) {
  return (req: AgentCall): Promise<AgentReply> =>
    new Promise((resolve, reject) => {
      // The prompt goes through stdin: skills and diff are too long for an argument.
      const child = spawn('claude', cliArgs(req, o), { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.on('error', reject);
      child.on('close', (code) => {
        try {
          resolve(parseReply(out, code, !!req.schema));
        } catch (e) {
          reject(e);
        }
      });
      child.stdin.end(req.prompt);
    });
}
