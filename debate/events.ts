import { relative } from 'node:path';
import type { LimitInfo } from './limits.ts';
import type { RunStats } from './types.ts';

export type CliResult = {
  is_error?: boolean;
  subtype?: string;
  session_id?: string;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  duration_ms?: number;
  modelUsage?: Record<string, { inputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; outputTokens?: number }>;
  errors?: string[];
};

type Block = { type: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown };
type Event = CliResult & {
  type?: string;
  parent_tool_use_id?: string | null;
  rate_limit_info?: LimitInfo;
  message?: { usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }; content?: Block[] | string };
};

export type Listener = {
  tool(line: string): void;
  limits(info: LimitInfo): void;
  // The rest of what an agent does: a tool's whole input, what it returned, the agent's own words, and the path of a file it changed.
  detail?(kind: 'input' | 'result' | 'text' | 'changed', text: string): void;
  // Without it, stderr of the CLI goes straight to the terminal.
  stderr?(text: string): void;
};

// Text from agents goes to the terminal, so escape sequences and other control characters are dropped.
export const clean = (text: string) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\t/g, '  ').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');

const TWO_WORDS = /^(git|npm|npx|pnpm|yarn|bun|dotnet|cargo|go|make|docker)$/;

// Groups what fills the context: a tool by its name, a shell command by its program.
export function contextLabel(tool: string, input: Record<string, unknown> = {}): string {
  if (tool !== 'Bash') return tool;
  const segments = String(input.command ?? '').split(/&&|[;|\n]/).map((s) => s.trim()).filter(Boolean);
  const words = (segments.find((s) => !/^(cd|export|set)\b/.test(s)) ?? segments[0] ?? '').split(/\s+/).filter((w) => !/^\w+=/.test(w));
  const own = words.findIndex((w) => /devloop(\.mjs)?["']?$/.test(w));
  if (own >= 0) return `devloop ${words[own + 1] ?? ''}`.trim();
  return TWO_WORDS.test(words[0]) && words[1] ? `${words[0]} ${words[1]}` : words[0] || 'Bash';
}

// One line for the terminal. Control characters are dropped, because the text comes from an agent.
export function toolLine(root: string, tool: string, input: Record<string, unknown> = {}, contextTokens = 0): string {
  const path = typeof input.file_path === 'string' ? relative(root, input.file_path) : undefined;
  const detail = String(path ?? input.command ?? input.pattern ?? input.description ?? '').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').slice(0, 100);
  return [tool, detail].filter(Boolean).join(' ') + (contextTokens ? ` · ${Math.round(contextTokens / 1000)}k tokens in context` : '');
}

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (typeof b?.text === 'string' ? b.text : '')).join('') : '';

// The file path is already in the tool line.
const inputText = (input: Record<string, unknown> = {}) =>
  Object.entries(input).flatMap(([k, v]) => (typeof v === 'string' && k !== 'file_path' ? [`${k}: ${v}`] : [])).join('\n');

// Reads the stream-json output of one `claude` run. Unknown events and fields are skipped, so a new CLI version does not break the run.
export function eventReader(root: string, on: Listener) {
  const context: RunStats['context'] = {};
  const labels = new Map<string, string>();
  let rest = '';
  let result: CliResult | undefined;
  let sessionStarted = false;
  let noise = '';

  function handle(line: string) {
    if (!line.trim()) return;
    let e: Event | null;
    try {
      e = JSON.parse(line);
    } catch {
      noise += `${line}\n`;
      return;
    }
    if (e?.session_id) sessionStarted = true;
    if (e?.type === 'result') result = e;
    if (e?.type === 'rate_limit_event' && e.rate_limit_info) on.limits(e.rate_limit_info);
    const blocks = Array.isArray(e?.message?.content) ? e.message.content : [];
    for (const b of blocks) {
      if (b.type === 'tool_use' && b.name && b.name !== 'StructuredOutput') {
        const u = e!.parent_tool_use_id ? undefined : e!.message!.usage;
        on.tool(toolLine(root, b.name, b.input, (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0)));
        on.detail?.('input', inputText(b.input));
        if (/^(Edit|Write)$/.test(b.name) && typeof b.input?.file_path === 'string') on.detail?.('changed', b.input.file_path);
        // A subagent's tools fill its own context, not this one.
        if (b.id && !e!.parent_tool_use_id) labels.set(b.id, contextLabel(b.name, b.input));
      }
      if (b.type === 'text' && e!.type === 'assistant') on.detail?.('text', textOf([b]));
      if (b.type === 'tool_result') on.detail?.('result', textOf(b.content));
      const label = b.type === 'tool_result' && labels.get(b.tool_use_id ?? '');
      if (label) {
        const c = (context[label] ??= { calls: 0, chars: 0 });
        c.calls++;
        c.chars += textOf(b.content).length;
      }
    }
  }

  return {
    feed(chunk: string) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      lines.forEach(handle);
    },
    end() {
      handle(rest);
      rest = '';
      return { result, sessionStarted, noise, context };
    },
  };
}
