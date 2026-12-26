import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { IMPLEMENTER_DENY, cliArgs, parseReply } from '../debate/claude.ts';
import type { CliOptions } from '../debate/claude.ts';
import { AgentError } from '../debate/types.ts';
import type { AgentCall } from '../debate/types.ts';

const O: CliOptions = { pluginDir: '/plug', model: 'opus', effort: DEFAULTS.debate.effort };
const req = (agent: AgentCall['agent'], extra: Partial<AgentCall> = {}): AgentCall => ({
  agent, prompt: 'p', sessionId: 'sid-1', resume: false, ...extra,
});
const args = (agent: AgentCall['agent'], extra: Partial<AgentCall> = {}, o = O) => cliArgs(req(agent, extra), o);
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];
// Values of a variadic flag: everything up to the next `--flag`.
const values = (a: string[], flag: string) => {
  const rest = a.slice(a.indexOf(flag) + 1);
  const end = rest.findIndex((x) => x.startsWith('--'));
  return end < 0 ? rest : rest.slice(0, end);
};
const AGENTS = Object.keys(DEFAULTS.debate.effort) as AgentCall['agent'][];
const READ_ONLY = ['critic', 'reviewer-security', 'reviewer-arch', 'judge'] as const;

describe('cliArgs', () => {
  it.each(AGENTS)('%s: project settings only, this plugin by --plugin-dir, JSON output, print mode', (agent) => {
    const a = args(agent);
    expect(a).toContain('-p');
    expect(after(a, '--setting-sources')).toBe('project');
    expect(after(a, '--plugin-dir')).toBe('/plug');
    expect(after(a, '--output-format')).toBe('json');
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

  it.each(READ_ONLY)('%s: dontAsk, no allowedTools, tools come from frontmatter', (agent) => {
    const a = args(agent);
    expect(after(a, '--agent')).toBe(`devloop:${agent}`);
    expect(after(a, '--permission-mode')).toBe('dontAsk');
    expect(a).not.toContain('--allowedTools');
    expect(a).not.toContain('--disallowedTools');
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

  it('first call creates the session, later calls resume it', () => {
    const first = args('critic');
    expect(after(first, '--session-id')).toBe('sid-1');
    expect(first).not.toContain('--resume');
    const next = args('critic', { resume: true });
    expect(after(next, '--resume')).toBe('sid-1');
    expect(next).not.toContain('--session-id');
  });

  it('effort defaults to high for the judge and xhigh for the others', () => {
    expect(after(args('judge'), '--effort')).toBe('high');
    for (const a of AGENTS.filter((x) => x !== 'judge')) expect(after(args(a), '--effort')).toBe('xhigh');
  });

  it('model and effort come from the options, for every call', () => {
    const o = { ...O, model: 'sonnet', effort: { ...O.effort, critic: 'medium' } };
    for (const a of AGENTS) expect(after(args(a, {}, o), '--model')).toBe('sonnet');
    expect(after(args('critic', {}, o), '--effort')).toBe('medium');
  });

  it('--effort replaces the table for every agent', () => {
    for (const a of AGENTS) expect(after(args(a, {}, { ...O, effortAll: 'medium' }), '--effort')).toBe('medium');
  });

  it('--security-effort wins only for the security reviewer and /security-review', () => {
    const security = [req('reviewer-security'), req('command', { prompt: '/security-review' })];
    for (const r of security) {
      expect(after(cliArgs(r, { ...O, effortAll: 'medium', securityEffort: 'xhigh' }), '--effort')).toBe('xhigh');
      expect(after(cliArgs(r, { ...O, securityEffort: 'max' }), '--effort')).toBe('max');
      expect(after(cliArgs(r, { ...O, effortAll: 'medium' }), '--effort')).toBe('medium');
    }
    const others = [...AGENTS.filter((a) => a !== 'reviewer-security' && a !== 'command').map((a) => req(a)), req('command', { prompt: '/code-review' })];
    for (const r of others) expect(after(cliArgs(r, { ...O, effortAll: 'medium', securityEffort: 'xhigh' }), '--effort')).toBe('medium');
    expect(after(cliArgs(req('judge'), { ...O, securityEffort: 'max' }), '--effort')).toBe('high');
  });

  it('passes the schema only when given', () => {
    expect(args('critic')).not.toContain('--json-schema');
    expect(after(args('critic', { schema: { type: 'object' } }), '--json-schema')).toBe('{"type":"object"}');
  });
});
describe('parseReply', () => {
  const success = (extra: object = {}) =>
    JSON.stringify({ subtype: 'success', is_error: false, session_id: 's', result: 'text', structured_output: { a: 1 }, total_cost_usd: 1.25, ...extra });

  it('non-JSON is an AgentError, with no session and no cost', () => {
    const e = catchErr(() => parseReply('Error: boom', 1, true));
    expect(e).toBeInstanceOf(AgentError);
    expect(e.message).toContain('exit 1');
    expect(e.sessionStarted).toBe(false);
    expect(e.costUsd).toBe(0);
    expect(catchErr(() => parseReply('', 0, true))).toBeInstanceOf(AgentError);
  });

  it('is_error takes sessionStarted and cost from the JSON', () => {
    const e = catchErr(() => parseReply(success({ is_error: true }), 0, true));
    expect(e).toBeInstanceOf(AgentError);
    expect(e.sessionStarted).toBe(true);
    expect(e.costUsd).toBe(1.25);
  });

  it('a non-success subtype is an AgentError', () => {
    const e = catchErr(() => parseReply(JSON.stringify({ subtype: 'error_max_turns', session_id: 's', total_cost_usd: 2, errors: ['too long'] }), 0, true));
    expect(e).toBeInstanceOf(AgentError);
    expect(e.message).toContain('error_max_turns');
    expect(e.message).toContain('too long');
    expect(e.sessionStarted).toBe(true);
    expect(e.costUsd).toBe(2);
  });

  it('a non-zero exit code is an AgentError even with a success body', () => {
    expect(catchErr(() => parseReply(success(), 1, true))).toBeInstanceOf(AgentError);
  });

  it('missing session_id means the session was not started', () => {
    const e = catchErr(() => parseReply(JSON.stringify({ subtype: 'error_during_execution' }), 1, true));
    expect(e.sessionStarted).toBe(false);
    expect(e.costUsd).toBe(0);
  });

  it('missing structured_output when JSON was requested is an AgentError', () => {
    const body = JSON.stringify({ subtype: 'success', session_id: 's', result: 'x', total_cost_usd: 3 });
    const e = catchErr(() => parseReply(body, 0, true));
    expect(e).toBeInstanceOf(AgentError);
    expect(e.sessionStarted).toBe(true);
    expect(e.costUsd).toBe(3);
  });

  it('success returns output, text and cost', () => {
    expect(parseReply(success(), 0, true)).toEqual({ output: { a: 1 }, text: 'text', costUsd: 1.25 });
  });

  it('without a schema the text alone is enough', () => {
    const body = JSON.stringify({ subtype: 'success', session_id: 's', result: 'review text', total_cost_usd: 0.5 });
    expect(parseReply(body, 0, false)).toEqual({ output: undefined, text: 'review text', costUsd: 0.5 });
  });
});

function catchErr(fn: () => unknown): AgentError {
  try {
    fn();
  } catch (e) {
    return e as AgentError;
  }
  throw new Error('did not throw');
}
