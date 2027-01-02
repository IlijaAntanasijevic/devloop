import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import { clock } from './limits.ts';
import type { Deps, Question } from './types.ts';

export const left = (ms: number) => `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m ${Math.floor((ms % 60_000) / 1000)}s`;

// Checks the clock instead of one long timer, because timers stop while the computer sleeps.
export async function sleepUntil(at: number, tick: (rest: number) => void) {
  for (let rest = at - Date.now(); rest > 0; rest = at - Date.now()) {
    tick(rest);
    await new Promise((r) => setTimeout(r, Math.min(rest, 1000)));
  }
}

// Why a question can or cannot wait, for both terminals.
export const marks = (q: Question) =>
  q.blocks === undefined ? '' : `${q.blocks ? 'Blocks' : 'Does not block'}${q.why ? `: ${q.why.replace(/\.?\s*$/, '')}` : ''}.${q.sensitive && q.sensitive !== 'no' ? ` Sensitive: ${q.sensitive}. Until you answer: ${(q.strictest || 'nothing is allowed').replace(/\.?\s*$/, '')}.` : ''}`;
export const LATER = { yes: 'at the end again; without an answer the work stops there', no: 'on the list in docs/QUESTIONS.md, and the work goes on' };

// Plain text output, for scripts, pipes and --plain: the script's menus, agents' questions and the status line.
export function terminal(input: Readable, output: Writable & { isTTY?: boolean }): Pick<Deps, 'ask' | 'answer' | 'confirm' | 'log' | 'waitUntil'> & { activity(line: string): void; close(): void } {
  const rl = createInterface({ input, output });
  // Status of the step now running; readline emits 'line' only while no question waits for an answer.
  let status = '';
  rl.on('line', () => output.write(['No question is waiting.', status && `${status}.`, 'Ctrl+C to quit.'].filter(Boolean).join(' ') + '\n'));

  let asking: Promise<unknown> = Promise.resolve();
  // Reviewers run in parallel, so questions are queued one at a time.
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = asking.then(run);
    asking = next.catch(() => undefined);
    return next;
  }

  return {
    ask(question, choices) {
      return serial(async () => {
        const menu = Object.entries(choices).map(([k, v]) => `[${k}] ${v}`).join(', ');
        for (;;) {
          const a = (await rl.question(`\n${question}\n${menu}: `)).trim().toLowerCase();
          if (a in choices) return a;
        }
      });
    },
    // An agent's question, shown like AskUserQuestion: offered answers, your own answer, or stop.
    answer(agent, q, n, total, talk = []) {
      return serial(async () => {
        const menu = [
          ...q.options.map((o, i) => `  [${i + 1}] ${o.label}: ${o.description}`),
          '  [o] other answer',
          ...(agent === 'devloop' ? [] : ['  [a] ask back']),
          ...(q.blocks === undefined ? [] : [`  [l] answer later: ${q.blocks ? LATER.yes : LATER.no}`]),
          '  [s] stop',
        ].join('\n');
        const about = [marks(q), ...talk].filter(Boolean).map((x) => `\n${x}`).join('');
        for (;;) {
          const a = (await rl.question(`\n${agent} asks (question ${n} of ${total}, ${total - n} left after it): ${q.question}${about}\n${menu}\n> `)).trim().toLowerCase();
          if (a === 's') return null;
          if (a === 'l' && q.blocks !== undefined) return { later: true };
          if (a === 'o' || (a === 'a' && agent !== 'devloop')) {
            const own = (await rl.question(a === 'o' ? 'Your answer: ' : 'Your question to the agent: ')).trim();
            if (own) return a === 'o' ? own : { ask: own };
            continue;
          }
          const o = q.options[Number(a) - 1];
          if (o) return `${o.label}: ${o.description}`;
        }
      });
    },
    confirm(title, markdown) {
      return serial(async () => {
        output.write(`\n${title}\n\n${markdown}\n`);
        for (;;) {
          const a = (await rl.question('[y] accept, [c] write what to change, [s] stop: ')).trim().toLowerCase();
          if (a === 'y') return true;
          if (a === 's') return null;
          const own = a === 'c' ? (await rl.question('What to change: ')).trim() : '';
          if (own) return own;
        }
      });
    },
    log(line) {
      status = line;
      output.write(line + '\n');
    },
    // What an agent is doing now; the status stays on the step.
    activity(line) {
      output.write(`  ${line}\n`);
    },
    async waitUntil(at, why) {
      const step = status;
      status = `${why}. Waiting until ${clock(at)}, then the same step continues`;
      output.write(`${status}. Ctrl+C is safe: the next start resumes here.\n`);
      await sleepUntil(at, (rest) => output.isTTY && output.write(`\r\x1b[K${left(rest)} left`));
      if (output.isTTY) output.write('\r\x1b[K');
      status = step;
      output.write('The wait is over, continuing.\n');
    },
    close: () => rl.close(),
  };
}
