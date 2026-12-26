import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import type { Deps } from './types.ts';

// The owner's terminal: the script's menus, agents' questions and the status line.
export function terminal(input: Readable, output: Writable): Pick<Deps, 'ask' | 'answer' | 'log'> & { close(): void } {
  const rl = createInterface({ input, output });
  // Status of the step now running; readline emits 'line' only while no question waits for an answer.
  let status = '';
  rl.on('line', () => output.write(['Nijedno pitanje ne čeka.', status && `${status}.`, 'Ctrl+C za prekid.'].filter(Boolean).join(' ') + '\n'));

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
    answer(agent, q) {
      return serial(async () => {
        const menu = q.options.map((o, i) => `  [${i + 1}] ${o.label}: ${o.description}`).join('\n');
        for (;;) {
          const a = (await rl.question(`\n${agent} pita: ${q.question}\n${menu}\n  [d] drugi odgovor\n  [s] stani\n> `)).trim().toLowerCase();
          if (a === 's') return null;
          if (a === 'd') {
            const own = (await rl.question('Tvoj odgovor: ')).trim();
            if (own) return own;
            continue;
          }
          const o = q.options[Number(a) - 1];
          if (o) return `${o.label}: ${o.description}`;
        }
      });
    },
    log(line) {
      status = line;
      output.write(line + '\n');
    },
    close: () => rl.close(),
  };
}
