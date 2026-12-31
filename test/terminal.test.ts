import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { terminal } from '../debate/terminal.ts';
import { blocks, question, waits } from './harness.ts';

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
    t.log('[22%] Implementation, round 1 of at most 3: critic');
    await type('');
    await new Promise((r) => setTimeout(r, 5));
    expect(out()).toContain('No question is waiting. Ctrl+C to quit.');
    expect(out()).toContain('No question is waiting. [22%] Implementation, round 1 of at most 3: critic. Ctrl+C to quit.');
    t.close();
  });

  it('a line that answers a menu is not treated as idle input', async () => {
    const { t, type, out } = setup();
    const a = t.ask('Continue?', { y: 'yes, continue', n: 'no, stop' });
    await type('x');
    await type('N');
    expect(await a).toBe('n');
    expect(out()).not.toContain('No question');
    t.close();
  });

  it("agent question: a number picks the option, 'o' takes your own words, 's' stops", async () => {
    const { t, type, out } = setup();
    const picked = t.answer('critic', question('Q1'), 1, 3);
    await type('9');
    await type('2');
    expect(await picked).toBe('B: option b');

    const own = t.answer('critic', question('Q2'), 2, 3);
    await type('o');
    await type('');
    await type('o');
    await type('  my own words ');
    expect(await own).toBe('my own words');
    // How many questions of the batch are left.
    expect(out()).toContain('critic asks (question 1 of 3, 2 left after it): Q1');
    expect(out()).toContain('critic asks (question 2 of 3, 1 left after it): Q2');

    const stop = t.answer('judge', question('Q3'), 1, 1);
    await type('s');
    expect(await stop).toBeNull();
    t.close();
  });

  it("'a' asks back and 'l' answers later; the script's own questions have neither", async () => {
    const { t, type, out } = setup();
    const back = t.answer('critic', waits('Q1', { sensitive: 'access', strictest: 'nobody' }), 1, 1, ['You: earlier?']);
    await type('a');
    await type('why?');
    expect(await back).toEqual({ ask: 'why?' });
    expect(out()).toContain('Does not block: can wait. Sensitive: access. Until you answer: nobody.');
    expect(out()).toContain('You: earlier?');
    const later = t.answer('critic', blocks('Q2'), 1, 1);
    await type('l');
    expect(await later).toEqual({ later: true });
    const own = t.answer('devloop', question('Q3'), 1, 1);
    await type('a');
    await type('l');
    await type('1');
    expect(await own).toBe('A: option a');
    t.close();
  });

  it('a whole text is accepted, changed in own words or stopped', async () => {
    const { t, type, out } = setup();
    const change = t.confirm('Plan', '## Rules');
    await type('c');
    await type('shorter');
    expect(await change).toBe('shorter');
    const yes = t.confirm('Plan', '## Rules');
    await type('y');
    expect(await yes).toBe(true);
    const stop = t.confirm('Plan', '## Rules');
    await type('s');
    expect(await stop).toBeNull();
    expect(out()).toContain('Plan\n\n## Rules');
    t.close();
  });

  it('a wait says until when, ends on the clock and gives the status back to the step', async () => {
    const { t, type, out } = setup();
    t.log('[22%] critic');
    const wait = t.waitUntil(Date.now() + 40, 'The 5-hour usage limit is at 93%');
    await type('');
    await wait;
    expect(out()).toMatch(/The 5-hour usage limit is at 93%\. Waiting until \d\d:\d\d/);
    expect(out()).toMatch(/No question is waiting\. The 5-hour usage limit/);
    await type('');
    await new Promise((r) => setTimeout(r, 5));
    expect(out()).toContain('No question is waiting. [22%] critic.');
    t.close();
  });

  it('agent activity does not replace the status', async () => {
    const { t, type, out } = setup();
    t.log('[22%] critic');
    t.activity('critic: Read a.ts');
    await type('');
    await new Promise((r) => setTimeout(r, 5));
    expect(out()).toContain('  critic: Read a.ts\n');
    expect(out()).toContain('No question is waiting. [22%] critic.');
    t.close();
  });
});
