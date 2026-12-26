import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { terminal } from '../debate/terminal.ts';
import { question } from './harness.ts';

function setup() {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = '';
  output.on('data', (d) => (text += d));
  const t = terminal(input, output);
  // Typed after the menu is on screen, as the owner does.
  const type = async (line: string) => {
    await new Promise((r) => setTimeout(r, 5));
    input.write(line + '\n');
  };
  return { t, type, out: () => text };
}

describe('terminal', () => {
  it('input while no question waits is answered with the status and how to stop', async () => {
    const { t, type, out } = setup();
    await type('s');
    t.log('[22 %] Implementacija, runda 1 od najviše 3: critic');
    await type('');
    await new Promise((r) => setTimeout(r, 5));
    expect(out()).toContain('Nijedno pitanje ne čeka. Ctrl+C za prekid.');
    expect(out()).toContain('Nijedno pitanje ne čeka. [22 %] Implementacija, runda 1 od najviše 3: critic. Ctrl+C za prekid.');
    t.close();
  });

  it('a line that answers a menu is not treated as idle input', async () => {
    const { t, type, out } = setup();
    const a = t.ask('Nastavi?', { d: 'nastavi', n: 'stani' });
    await type('x');
    await type('N');
    expect(await a).toBe('n');
    expect(out()).not.toContain('Nijedno pitanje');
    t.close();
  });

  it("agent question: a number picks the option, 'd' takes your own words, 's' stops", async () => {
    const { t, type } = setup();
    const picked = t.answer('critic', question('Q1'));
    await type('9');
    await type('2');
    expect(await picked).toBe('B: option b');

    const own = t.answer('critic', question('Q2'));
    await type('d');
    await type('');
    await type('d');
    await type('  svojim rečima ');
    expect(await own).toBe('svojim rečima');

    const stop = t.answer('judge', question('Q3'));
    await type('s');
    expect(await stop).toBeNull();
    t.close();
  });
});
