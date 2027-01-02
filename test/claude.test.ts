import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { IMPLEMENTER_DENY, callClaude, cliArgs, parseReply } from '../debate/claude.ts';
import type { CliOptions } from '../debate/claude.ts';
import type { LimitInfo } from '../debate/limits.ts';
import { AgentError } from '../debate/types.ts';
import type { AgentCall, AgentConfig } from '../debate/types.ts';

const STREAM = fileURLToPath(new URL('fixtures/stream.jsonl', import.meta.url));
const O: CliOptions = { pluginDir: '/plug' };
const MAX: Record<string, AgentConfig> = { ...DEFAULTS.debate.profiles.max, planner: { model: 'opus', effort: 'high' } };
const req = (agent: AgentCall['agent'], extra: Partial<AgentCall> = {}): AgentCall => ({
  agent, name: agent === 'command' ? '/code-review' : agent, ...MAX[agent], prompt: 'p', sessionId: 'sid-1', resume: false, ...extra,
});
const args = (agent: AgentCall['agent'], extra: Partial<AgentCall> = {}, o = O) => cliArgs(req(agent, extra), o);
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];
// Values of a variadic flag: everything up to the next `--flag`.
const values = (a: string[], flag: string) => {
  const rest = a.slice(a.indexOf(flag) + 1);
  const end = rest.findIndex((x) => x.startsWith('--'));
  return end < 0 ? rest : rest.slice(0, end);
};
const AGENTS = Object.keys(MAX) as AgentCall['agent'][];
const READ_ONLY = ['critic', 'reviewer-security', 'reviewer-arch', 'judge', 'planner'] as const;

describe('cliArgs', () => {
  it.each(AGENTS)('%s: project settings only, this plugin by --plugin-dir, event stream, print mode, no personal connections', (agent) => {
    const a = args(agent);
    expect(a).toContain('-p');
    expect(after(a, '--setting-sources')).toBe('project');
    expect(after(a, '--plugin-dir')).toBe('/plug');
    expect(after(a, '--output-format')).toBe('stream-json');
    expect(a).toContain('--verbose'); // stream-json needs it under -p
    expect(a).toContain('--strict-mcp-config');
    expect(a).not.toContain('--mcp-config');
  });

  it('implementer may not touch git history or gh', () => {
    const a = args('implementer');
    expect(after(a, '--agent')).toBe('devloop:implementer');
    const denied = values(a, '--disallowedTools');
    for (const d of ['Bash(git commit *)', 'Bash(git push *)', 'Bash(git checkout *)', 'Bash(git switch *)', 'Bash(git reset *)', 'Bash(gh *)']) {
      expect(denied).toContain(d);
    }
    expect(denied).toEqual(IMPLEMENTER_DENY);
    expect(denied).toContain('AskUserQuestion'); // under -p nobody answers; questions go through JSON
    expect(after(a, '--permission-mode')).toBe('acceptEdits');
  });

  it('the implementer before the debate only reads', () => {
    const a = args('implementer', { readOnly: true });
    expect(after(a, '--agent')).toBe('devloop:implementer');
    expect(after(a, '--tools')).toBe('Read,Grep,Glob');
    expect(after(a, '--permission-mode')).toBe('dontAsk');
    expect(a).not.toContain('--allowedTools');
  });

  it.each(READ_ONLY)('%s: dontAsk, no allowedTools, tools come from frontmatter', (agent) => {
    const a = args(agent);
    expect(after(a, '--agent')).toBe(`devloop:${agent}`);
    expect(after(a, '--permission-mode')).toBe('dontAsk');
    expect(a).not.toContain('--allowedTools');
    expect(a).not.toContain('--disallowedTools');
  });

  it('the planner of a project may read exactly what the owner gave, never the secrets next to it', () => {
    const a = args('planner', { sources: [{ path: '/old/my app', parts: ['src/**', 'app/[id].ts'] }, { path: '/notes/[1].md' }] });
    expect(values(a, '--allowedTools')).toEqual(['Read(//old/my app/src/**)', 'Read(//old/my app/app/\\[id\\].ts)', 'Read(//notes/\\[1\\].md)']);
    expect(values(a, '--disallowedTools')).toEqual(expect.arrayContaining(['Read(//old/my app/**/.env)', 'Read(//old/my app/**/*.pem)']));
    expect(after(a, '--tools')).toBe('Read,Grep,Glob');
    // Only files, so there is no folder with secrets.
    expect(args('planner', { sources: [{ path: '/n.md' }] })).not.toContain('--disallowedTools');
  });

  it('the notes are in the system prompt, also of a slash command; the note-taker has no tools', () => {
    for (const x of [args('critic', { notes: 'NOTES' }), args('implementer', { notes: 'NOTES', resume: true }), args('command', { notes: 'NOTES' })]) expect(after(x, '--append-system-prompt')).toBe('NOTES');
    expect(args('critic', { notes: '' })).not.toContain('--append-system-prompt');
    const taker = args('note-taker', { model: 'opus', effort: 'high' });
    expect([after(taker, '--tools'), after(taker, '--permission-mode')]).toEqual(['', 'dontAsk']);
    expect(taker).not.toContain('--allowedTools');
  });

  it('the researcher has the web and no files', () => {
    const a = args('researcher', { model: 'opus', effort: 'high' });
    expect(after(a, '--agent')).toBe('devloop:researcher');
    expect(after(a, '--tools')).toBe('WebSearch,WebFetch');
    expect(values(a, '--allowedTools')).toEqual(['WebSearch', 'WebFetch']);
    expect(after(a, '--permission-mode')).toBe('dontAsk');
  });

  it('bundled commands get read-only tools and no write or bare Bash', () => {
    const a = args('command');
    expect(a).not.toContain('--agent');
    expect(after(a, '--permission-mode')).toBe('dontAsk');
    const allowed = values(a, '--allowedTools');
    expect(allowed).not.toContain('Bash');
    expect(allowed.filter((x) => x.startsWith('Bash('))).toEqual(expect.arrayContaining(['Bash(git diff *)', 'Bash(git log *)']));
    for (const w of ['Edit', 'Write', 'MultiEdit']) expect(allowed).not.toContain(w);
  });

  it('light start: every agent gets only its own tools', () => {
    const tools = (agent: AgentCall['agent']) => after(args(agent), '--tools').split(',');
    expect(tools('implementer').sort()).toEqual(['Bash', 'Edit', 'Glob', 'Grep', 'Read', 'Write']);
    for (const a of READ_ONLY) expect(tools(a).sort()).toEqual(['Glob', 'Grep', 'Read']);
    // /security-review works through subagents.
    expect(tools('command').sort()).toEqual(['Agent', 'Bash', 'Glob', 'Grep', 'Read']);
  });

  it('first call creates the session, later calls resume it', () => {
    const first = args('critic');
    expect(after(first, '--session-id')).toBe('sid-1');
    expect(first).not.toContain('--resume');
    const next = args('critic', { resume: true });
    expect(after(next, '--resume')).toBe('sid-1');
    expect(next).not.toContain('--session-id');
  });

  it('model and effort come from the call', () => {
    const a = args('critic', { model: 'sonnet', effort: 'medium' });
    expect(after(a, '--model')).toBe('sonnet');
    expect(after(a, '--effort')).toBe('medium');
  });

  it('--effort replaces the profile for every agent', () => {
    for (const a of AGENTS) expect(after(args(a, {}, { ...O, effortAll: 'medium' }), '--effort')).toBe('medium');
  });

  it('--security-effort wins only for the security reviewer and /security-review', () => {
    const security = [req('reviewer-security'), req('command', { name: '/security-review', prompt: '# Continue' })];
    for (const r of security) {
      expect(after(cliArgs(r, { ...O, effortAll: 'medium', securityEffort: 'xhigh' }), '--effort')).toBe('xhigh');
      expect(after(cliArgs(r, { ...O, securityEffort: 'max' }), '--effort')).toBe('max');
      expect(after(cliArgs(r, { ...O, effortAll: 'medium' }), '--effort')).toBe('medium');
    }
    const others = [...AGENTS.filter((a) => a !== 'reviewer-security' && a !== 'command').map((a) => req(a)), req('command')];
    for (const r of others) expect(after(cliArgs(r, { ...O, effortAll: 'medium', securityEffort: 'xhigh' }), '--effort')).toBe('medium');
    expect(after(cliArgs(req('judge'), { ...O, securityEffort: 'max' }), '--effort')).toBe('high');
  });

  it('passes the schema only when given', () => {
    expect(args('critic')).not.toContain('--json-schema');
    expect(after(args('critic', { schema: { type: 'object' } }), '--json-schema')).toBe('{"type":"object"}');
  });
});
describe('parseReply', () => {
  const result = (extra: object = {}) => ({ subtype: 'success', is_error: false, result: 'text', structured_output: { a: 1 }, total_cost_usd: 1.25, ...extra });
  const parse = (r: object | undefined, extra: object = {}, wantsJson = true) =>
    parseReply({ result: r, sessionStarted: true, noise: '', context: {}, exitCode: 0, effort: 'high', ...extra }, wantsJson);

  it('no result event is an AgentError with the exit code and the other output', () => {
    const e = catchErr(() => parse(undefined, { exitCode: 1, noise: 'Error: boom', sessionStarted: false }));
    expect(e).toBeInstanceOf(AgentError);
    expect(e.message).toContain('exit 1');
    expect(e.message).toContain('Error: boom');
    expect(e.message).toContain('may not be supported');
    expect(e).toMatchObject({ sessionStarted: false, costUsd: 0, limit: false });
    // Cut off in the middle: the session exists, so the retry must resume it.
    expect(catchErr(() => parse(undefined, { exitCode: null })).sessionStarted).toBe(true);
  });

  it('is_error and a non-success subtype keep the session, the cost and the usage', () => {
    expect(catchErr(() => parse(result({ is_error: true })))).toMatchObject({ sessionStarted: true, costUsd: 1.25, limit: false });
    const e = catchErr(() => parse({ subtype: 'error_max_turns', total_cost_usd: 2, duration_ms: 7, modelUsage: { opus: { outputTokens: 3 } }, errors: ['too long'] }));
    expect(e.message).toContain('error_max_turns: too long');
    expect(e.costUsd).toBe(2);
    expect(e.run).toMatchObject({ ms: 7, tokens: { output: 3, input: 0 } });
  });

  it('knows a usage limit from other errors', () => {
    const limit = (text: string) => catchErr(() => parse(result({ is_error: true, result: text }), { exitCode: 1 })).limit;
    expect(limit("You've hit your 5-hour limit \u00b7 resets 2:30pm (Europe/Amsterdam)")).toBe(true);
    expect(limit("You've hit your session limit \u00b7 resets 6:40pm (Europe/Amsterdam)")).toBe(true);
    expect(limit('Fable 5.2 requires usage credits. Switch to another model')).toBe(false); // waiting would not help
    expect(limit('API Error: overloaded')).toBe(false);
  });

  it('a non-zero exit code is an AgentError even with a success body', () => {
    expect(catchErr(() => parse(result(), { exitCode: 1 }))).toBeInstanceOf(AgentError);
  });

  it('missing structured_output when JSON was requested is an AgentError', () => {
    expect(catchErr(() => parse(result({ structured_output: undefined }))).costUsd).toBe(1.25);
    expect(parse(result({ structured_output: undefined }), {}, false)).toMatchObject({ output: undefined, text: 'text' });
  });

  it('success returns output, text, cost and what the run used', () => {
    // Subagents can run on another model; `usage` would leave them out.
    const modelUsage = { opus: { inputTokens: 1, cacheReadInputTokens: 2, cacheCreationInputTokens: 3, outputTokens: 4 }, haiku: { inputTokens: 10, outputTokens: 10 } };
    expect(parse(result({ modelUsage, usage: { output_tokens: 1 }, duration_ms: 9 }))).toEqual({
      output: { a: 1 }, text: 'text', costUsd: 1.25, run: { ms: 9, effort: 'high', context: {}, tokens: { input: 11, cacheRead: 2, cacheWrite: 3, output: 14 } },
    });
  });
});

describe('callClaude', () => {
  // A stand-in for the CLI.
  async function withClaude(script: string, use: (dir: string) => Promise<void>) {
    const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
    writeFileSync(join(dir, 'claude'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${dir}:${path}`;
    try {
      await use(dir);
    } finally {
      process.env.PATH = path;
    }
  }

  it('runs claude, reports the tools and limits live and returns the answer', () =>
    withClaude(`cat > /dev/null\ncat '${STREAM}'`, async (dir) => {
      const seen: string[] = [];
      const limits: LimitInfo[] = [];
      const reply = await callClaude(dir, O, (name) => ({ tool: (l) => seen.push(`${name}: ${l}`), limits: (i) => limits.push(i) }))(req('critic', { schema: {} }));
      expect(reply.output).toHaveProperty('summary');
      expect(reply.run!.tokens.cacheRead).toBe(7027);
      expect(seen[2]).toContain('critic: Bash ls src');
      expect(limits).toHaveLength(1);
    }));

  it('the researcher runs in an empty folder of its own, so no file tells it about the project', () =>
    withClaude(`pwd >&2\nls -A >&2\ncat '${STREAM}'`, async (dir) => {
      let stderr = '';
      const listen = () => ({ tool: () => {}, limits: () => {}, stderr: (t: string) => (stderr += t) });
      for (const resume of [false, true]) await callClaude(dir, O, listen)(req('researcher', { schema: {}, model: 'opus', effort: 'high', sessionId: 'research-1', resume }));
      const [first, second, ...rest] = stderr.trim().split('\n');
      expect(first).toMatch(/devloop-research-1$/);
      expect(second).toBe(first);
      expect(rest).toEqual([]);
    }));

  it('gives stderr to a listener that wants it, so it does not write over the screen', () =>
    withClaude(`echo warning >&2\ncat '${STREAM}'`, async (dir) => {
      let stderr = '';
      await callClaude(dir, O, () => ({ tool: () => {}, limits: () => {}, stderr: (t) => (stderr += t) }))(req('critic', { schema: {} }));
      expect(stderr).toBe('warning\n');
    }));

  it('the signal ends a running call', () =>
    withClaude("trap 'touch ended; exit 1' TERM\ntouch started\nwhile :; do sleep 0.05; done", async (dir) => {
      const stop = new AbortController();
      const call = callClaude(dir, { ...O, signal: stop.signal }, () => ({ tool: () => {}, limits: () => {} }))(req('critic'));
      const failed = expect(call).rejects.toThrow('aborted');
      await vi.waitFor(() => expect(existsSync(join(dir, 'started'))).toBe(true));
      stop.abort();
      await failed;
      await vi.waitFor(() => expect(existsSync(join(dir, 'ended'))).toBe(true));
    }));
});

function catchErr(fn: () => unknown): AgentError {
  try {
    fn();
  } catch (e) {
    return e as AgentError;
  }
  throw new Error('did not throw');
}
