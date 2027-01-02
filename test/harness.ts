// Fake Deps for loop tests: scripted agents, verify and owner answers; records everything in order.
import { AgentError } from '../debate/types.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMemory } from '../plan/memory.ts';
import type { AgentCall, AgentReply, Deps, Decision, Finding, ImplementerOutput, Judgement, Limits, Question, Reply, Review, State, Way } from '../debate/types.ts';

export const finding = (id: string, blocking = true): Finding => ({
  id, blocking, rules: ['API1:2023'], file: 'backend/A.cs', line: 1, description: `desc ${id}`, suggestion: 's',
});
export const review = (...findings: Finding[]): Review => ({ findings, summary: 'sum', questions: [] });
export const question = (text: string): Question => ({
  question: text, options: [{ label: 'A', description: 'option a' }, { label: 'B', description: 'option b' }],
});
// A question that can wait, and one that cannot.
export const waits = (text: string, o: Partial<Question> = {}): Question => ({ ...question(text), blocks: false, why: 'can wait', sensitive: 'no', strictest: '', ...o });
export const blocks = (text: string): Question => waits(text, { blocks: true, why: 'all depends on it' });
// Any agent output with these questions added.
export const asking = <T extends object>(output: T, ...texts: string[]) => ({ ...output, questions: texts.map(question) });
export const impl = (...ids: string[]): ImplementerOutput => ({
  summary: 'done', questions: [], responses: ids.map((id) => ({ id, status: 'fixed' as const, note: 'n' })),
});
export const decision = (id: string, verdict: 'upheld' | 'dismissed', blocking: boolean): Decision => ({
  id, verdict, blocking, duplicateOf: '', reason: `reason ${id}`,
});
export const judgement = (...decisions: Decision[]): Judgement => ({ decisions, summary: 'sum', questions: [] });

export const ok = (output: unknown, cost = 0, text = ''): AgentReply => ({ output, text, costUsd: cost });
export function agentError(message: string, opts: { started?: boolean; cost?: number; limit?: boolean } = {}): AgentError {
  const e = new AgentError(message);
  e.sessionStarted = opts.started ?? false;
  e.costUsd = opts.cost ?? 0;
  e.limit = opts.limit ?? false;
  return e;
}

type Script = (AgentReply | Error)[] | ((i: number, req: AgentCall) => AgentReply | Error);
export type Opts = {
  // Keyed by agent name; the bundled commands by their name ('/code-review', '/security-review').
  agents?: Record<string, Script>;
  verify?: boolean[]; // the last value repeats
  asks?: string[];
  // Owner answers to agent questions in order; null stops the debate.
  replies?: Reply[];
  // What the owner says about a whole text; accepts everything without it.
  confirms?: (true | string | null)[];
  // The remembered way for a postponed question, and the switch for being away.
  later?: Way;
  away?: Way;
  changed?: string[];
  // The usage limits as the CLI last reported them, asked for before every call.
  limits?: () => Limits;
};
export type Rec = AgentCall & { key: string; asks: number };

// Everything not scripted takes the clean path: no findings, nothing upheld, verify green.
const DEFAULTS: Record<string, Script> = {
  implementer: () => ok(impl()),
  critic: () => ok(review()),
  'reviewer-security': () => ok(review()),
  'reviewer-arch': () => ok(review()),
  judge: () => ok(judgement()),
  '/code-review': () => ok(undefined, 0, 'CR-TEXT'),
  '/security-review': () => ok(undefined, 0, 'SR-TEXT'),
};

export function makeDeps(opts: Opts = {}) {
  const events: string[] = [];
  const calls: Rec[] = [];
  const questions: { question: string; choices: Record<string, string> }[] = [];
  const agentQuestions: { agent: string; question: string; n: number; total: number }[] = [];
  const logs: string[] = [];
  const waits: { at: number; why: string }[] = [];
  const replies = [...(opts.replies ?? [])];
  const confirms = [...(opts.confirms ?? [])];
  const texts: { title: string; text: string }[] = [];
  let { later = '' }: { later?: Way | '' } = opts;
  // docs/QUESTIONS.md in memory.
  const list = new Map<string, { question: Question; way: string; answer: string }>();
  const saves: State[] = [];
  const skillCalls: string[][] = [];
  const counters: Record<string, number> = {};
  const answers = [...(opts.asks ?? [])];
  const verifies = [...(opts.verify ?? [true])];
  let ids = 0;

  const deps: Deps = {
    async callAgent(req) {
      const key = req.name;
      calls.push({ ...req, key, asks: questions.length });
      events.push(`call:${key}`);
      const script = opts.agents?.[key] ?? DEFAULTS[key];
      const i = (counters[key] = (counters[key] ?? -1) + 1);
      const r = typeof script === 'function' ? script(i, req) : script[i];
      if (r === undefined) throw new Error(`unscripted call #${i} of ${key}`);
      if (r instanceof Error) throw r;
      return r;
    },
    async verify() {
      events.push('verify');
      const ok = verifies.length > 1 ? verifies.shift()! : verifies[0];
      return { ok, output: ok ? 'GREEN-OUT' : 'RED-OUT' };
    },
    async diff() { return 'DIFF'; },
    async changedPaths() { return opts.changed ?? []; },
    async skillText(names) { skillCalls.push(names); return names.map((n) => `<skill ${n}>`).join('\n'); },
    async ask(question, choices) {
      events.push('ask');
      questions.push({ question, choices });
      const a = answers.shift();
      if (a === undefined) throw new Error(`unscripted ask: ${question}`);
      return a;
    },
    async answer(agent, q, n, total) {
      events.push(`answer:${agent}`);
      agentQuestions.push({ agent, question: q.question, n, total });
      const a = replies.shift();
      if (a === undefined) throw new Error(`unscripted answer: ${q.question}`);
      return a;
    },
    async confirm(title, text) {
      events.push('confirm');
      texts.push({ title, text });
      return confirms.length ? (confirms.shift() as true | string | null) : true;
    },
    questions: {
      later: () => later,
      remember: (way) => void (later = way),
      add(q, way) {
        const id = `Q-${list.size + 1}`;
        list.set(id, { question: q, way, answer: '' });
        return id;
      },
      answer: (id) => list.get(id)?.answer ?? '',
      close: (id) => void list.delete(id),
    },
    away: () => opts.away,
    limits: () => opts.limits?.() ?? {},
    async waitUntil(at, why) {
      events.push('wait');
      waits.push({ at, why });
    },
    memory: openMemory(mkdtempSync(join(tmpdir(), 'notes-'))),
    newId: () => `id-${++ids}`,
    async save(s) { saves.push(structuredClone(s)); },
    log(line) { logs.push(line); },
  };
  return { deps, events, calls, questions, agentQuestions, texts, list, logs, waits, saves, skillCalls };
}

export const agentsOf = (calls: Rec[]) => calls.map((c) => c.agent);
export const named = (calls: Rec[], key: string) => calls.filter((c) => c.key === key);
