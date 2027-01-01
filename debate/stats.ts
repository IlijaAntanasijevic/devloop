import { totalCost } from './loop.ts';
import { PHASE } from './types.ts';
import type { State } from './types.ts';

const k = (tokens: number) => (tokens < 1000 ? String(Math.round(tokens)) : `${Math.round(tokens / 1000)}k`);
export const time = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

function table(rows: string[][]): string {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((c, i) => (i < 2 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ').trimEnd()).join('\n');
}

const TOP_COMMANDS = 10;
const CHARS_PER_TOKEN = 4;

export function renderStats(s: State): string {
  type Row = { calls: number; ms: number; cost: number; fresh: number; cached: number; output: number };
  const zero = (): Row => ({ calls: 0, ms: 0, cost: 0, fresh: 0, cached: 0, output: 0 });
  const rows = new Map<string, Row>();
  const context: Record<string, { calls: number; chars: number }> = {};
  const total = zero();
  for (const c of s.calls) {
    const key = `${c.name}\t${c.model} ${c.effort}`;
    for (const r of [rows.get(key) ?? rows.set(key, zero()).get(key)!, total]) {
      r.calls++;
      r.ms += c.ms;
      r.cost += c.costUsd;
      r.fresh += c.tokens.input + c.tokens.cacheWrite;
      r.cached += c.tokens.cacheRead;
      r.output += c.tokens.output;
    }
    for (const [label, x] of Object.entries(c.context)) {
      const sum = (context[label] ??= { calls: 0, chars: 0 });
      sum.calls += x.calls;
      sum.chars += x.chars;
    }
  }
  const cells = (r: Row) => [String(r.calls), time(r.ms), `$${r.cost.toFixed(2)}`, k(r.fresh), k(r.cached), k(r.output)];
  const verifies = s.rounds.flatMap((r) => (r.verify ? [r.verify.ms ?? 0] : []));
  const findings = s.rounds.flatMap((r) => [r.critic, r.security, r.arch].flatMap((x) => x?.findings ?? []));
  const rounds = (['implementation', 'review', 'tools', 'late'] as const).filter((p) => p !== 'late' || s.late).map((p) => `${PHASE[p]} ${s.rounds.filter((r) => r.phase === p).length}`);
  const top = Object.entries(context).sort(([, a], [, b]) => b.chars - a.chars).slice(0, TOP_COMMANDS);
  const asked = s.answers.length;
  return [
    `${s.planning?.documents ? 'Documents of the project' : s.planning ? `Plan of ${s.branch}` : s.branch}: ${PHASE[s.phase]}, ${s.planning ? 'model' : 'profile'} ${s.profile}, $${totalCost(s).toFixed(2)} (estimate at API prices)`,
    ...(s.switched ? [`The implementer switched from ${s.switched.from} to opus after round ${s.switched.round}.`] : []),
    // Counted, to see whether asking everything before the debate works.
    `Questions ${s.planning ? 'before' : 'in'} the debate: ${asked}, postponed ${s.answers.filter((a) => a.postponed).length}.`,
    ...(s.planning ? [] : [`Rounds: ${rounds.join(', ')}. Findings over all rounds: ${findings.length}, blocking ${findings.filter((f) => f.blocking).length}.`]),
    '',
    table([
      ['Agent', 'Model', 'Calls', 'Time', 'Cost', 'New tokens', 'Cached', 'Output'],
      ...[...rows].map(([key, r]) => [...key.split('\t'), ...cells(r)]),
      ...(s.planning ? [] : [['verify', '', String(verifies.length), time(verifies.reduce((a, b) => a + b, 0)), '', '', '', '']]),
      ['Total', '', ...cells(total)],
    ]),
    '',
    'What put the most into the context (tokens are an estimate from the text length):',
    top.length ? table([['Command', '', 'Calls', 'Tokens'], ...top.map(([label, x]) => [label, '', String(x.calls), k(x.chars / CHARS_PER_TOKEN)])]) : 'Nothing yet.',
  ].join('\n');
}
