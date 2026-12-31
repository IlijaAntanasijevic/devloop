import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { clean, contextLabel, eventReader, toolLine } from '../debate/events.ts';
import { limitsFromText, limitsText, readLimits } from '../debate/limits.ts';
import type { LimitInfo } from '../debate/limits.ts';

// Recorded with Claude Code 2.1.332, cut down to the fields that matter.
const STREAM = readFileSync(fileURLToPath(new URL('fixtures/stream.jsonl', import.meta.url)), 'utf8');

function read(...chunks: string[]) {
  const tools: string[] = [];
  const limits: LimitInfo[] = [];
  const r = eventReader('/repo', { tool: (l) => tools.push(l), limits: (i) => limits.push(i) });
  chunks.forEach((c) => r.feed(c));
  return { ...r.end(), tools, limits };
}

describe('eventReader', () => {
  it('reads a recorded run: tools with files, limits, the result and what filled the context', () => {
    const r = read(STREAM);
    expect(r.tools).toEqual(['Read src/a.js', 'Grep const', 'Bash ls src'].map((l) => `${l} · 7k tokens in context`));
    expect(r.limits[0].unifiedWindows?.five_hour.utilization).toBe(0.32);
    expect(r.result).toMatchObject({ subtype: 'success', structured_output: { summary: expect.any(String) } });
    expect(r.context).toEqual({ Read: { calls: 1, chars: 24 }, Grep: { calls: 1, chars: 30 }, ls: { calls: 1, chars: 4 } });
    expect(r).toMatchObject({ sessionStarted: true, noise: '' });
  });

  it('gives the same result wherever the chunks are cut, and without a last newline', () => {
    const whole = read(STREAM);
    expect(read(...STREAM.trimEnd().match(/[\s\S]{1,7}/g)!)).toEqual(whole);
  });

  it('skips unknown events and fields, and keeps text that is not JSON for the error message', () => {
    const r = read('{"type":"brand_new","message":7}\n', 'null\n', '{"type":"assistant","message":{"content":[{"type":"new_block"}]}}\n', 'Error: not signed in\n');
    expect(r).toMatchObject({ tools: [], result: undefined, sessionStarted: false, noise: 'Error: not signed in\n' });
  });

  it("a subagent's tools are shown but do not count as this context", () => {
    const sub = { parent_tool_use_id: 'toolu_1' };
    const r = read(
      `${JSON.stringify({ type: 'assistant', ...sub, message: { usage: { input_tokens: 9000 }, content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: '/repo/a' } }] } })}\n`,
      `${JSON.stringify({ type: 'user', ...sub, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'abc' }] }] } })}\n`,
    );
    expect(r.tools).toEqual(['Read a']);
    expect(r.context).toEqual({});
  });

  it('details: whole input, output, the words of the agent and changed files', () => {
    const details: string[][] = [];
    const r = eventReader('/repo', { tool: () => {}, limits: () => {}, detail: (kind, text) => details.push([kind, text]) });
    const event = (type: string, ...content: object[]) => r.feed(`${JSON.stringify({ type, message: { content } })}\n`);
    event('assistant', { type: 'text', text: 'I will fix it.' }, { type: 'tool_use', id: 't', name: 'Edit', input: { file_path: '/repo/a', old_string: 'x', new_string: 'y', replace_all: false } });
    event('user', { type: 'tool_result', tool_use_id: 't', content: 'updated' });
    // A prompt for a subagent is a user message with text.
    event('user', { type: 'text', text: 'prompt' });
    expect(details).toEqual([['text', 'I will fix it.'], ['input', 'old_string: x\nnew_string: y'], ['changed', '/repo/a'], ['result', 'updated']]);
  });
});

describe('clean', () => {
  it('drops escape sequences and control characters, keeps lines and letters', () => {
    expect(clean('a\x1b[31mb\x1b[0m\r\n\tc\x07\x9b2J \u00e9')).toBe('ab\n  c2J \u00e9');
  });
});

describe('labels', () => {
  it.each([
    ['cd /repo && npm test -- a.test.ts', 'npm test'],
    ['CI=1 dotnet test --filter X | tail -5', 'dotnet test'],
    ['cat src/a.ts', 'cat'],
    ['node "/plug/bin/devloop.mjs" check', 'devloop check'],
    ['cd /repo', 'cd'],
    ['', 'Bash'],
  ])('%s -> %s', (command, label) => expect(contextLabel('Bash', { command })).toBe(label));

  it('a line for the terminal is short and has no control characters', () => {
    const line = toolLine('/repo', 'Bash', { command: `echo \x1b[2J\x07${'x'.repeat(500)}\nrm b` });
    expect(line).toMatch(/^Bash echo {2}?\[2J x+$/);
    expect(line.length).toBeLessThan(110);
  });
});

describe('limits', () => {
  const NOW = new Date(2026, 11, 26, 13, 0).getTime();
  const sec = (ms: number) => ms / 1000;

  it('reads both windows; a missing one keeps the last value', () => {
    const a = readLimits({ unifiedWindows: { five_hour: { utilization: 0.324, resetsAt: 100 }, seven_day: { utilization: 0.46, resetsAt: 200 } } }, {});
    expect(a).toEqual({ fiveHour: { percent: 32, resetsAt: 100_000, rejected: false }, weekly: { percent: 46, resetsAt: 200_000, rejected: false } });
    expect(readLimits({ status: 'allowed', resetsAt: 5, rateLimitType: 'five_hour' }, a)).toEqual(a);
    expect(readLimits({}, a)).toEqual(a);
  });

  it('a rejection wins over the windows, also for the weekly limit of one model', () => {
    expect(readLimits({ status: 'rejected', resetsAt: 7, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.99, resetsAt: 7 } } }, {}).fiveHour).toEqual({ percent: 100, resetsAt: 7000, rejected: true });
    expect(readLimits({ status: 'rejected', resetsAt: 9, rateLimitType: 'seven_day_opus' }, {}).weekly).toEqual({ percent: 100, resetsAt: 9000, rejected: true });
    // No reset time: not a limit one can wait out.
    expect(readLimits({ status: 'rejected' }, {})).toEqual({ fiveHour: undefined, weekly: undefined });
  });

  it.each([
    ['resets 2:30pm (Europe/Amsterdam)', new Date(2026, 11, 26, 14, 30)],
    ['resets 9pm (Europe/Amsterdam)', new Date(2026, 11, 26, 21, 0)],
    ['resets 12:40am (Europe/Amsterdam)', new Date(2026, 11, 27, 0, 40)],
    ['resets 12pm (Europe/Amsterdam)', new Date(2026, 11, 27, 12, 0)],
  ])('reads the reset from the error text: %s', (text, at) => {
    expect(limitsFromText(`You've hit your 5-hour limit · ${text}`, NOW).fiveHour).toEqual({ percent: 100, resetsAt: at.getTime(), rejected: true });
  });

  it('reads nothing from a weekly text, another error or an unknown form', () => {
    for (const text of ["You've hit your weekly limit · resets 3pm", 'API Error: resets 3pm', "You've hit your 5-hour limit"]) expect(limitsFromText(text, NOW)).toEqual({});
  });

  it('the status text leaves out a window that has reset', () => {
    const l = readLimits({ unifiedWindows: { five_hour: { utilization: 0.45, resetsAt: sec(NOW + 3_600_000) }, seven_day: { utilization: 0.39, resetsAt: sec(NOW + 9e8) } } }, {});
    expect(limitsText(l, NOW)).toBe('5h limit 45%, resets 14:00 · week 39%');
    expect(limitsText(l, NOW + 4_000_000)).toBe('week 39%');
    expect(limitsText({}, NOW)).toBe('');
  });
});
