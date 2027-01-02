import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';

const dir = fileURLToPath(new URL('../agents', import.meta.url));

function frontmatter(text: string): Record<string, string> {
  const lines = text.split('\n');
  expect(lines[0].trim()).toBe('---');
  const end = lines.indexOf('---', 1);
  const out: Record<string, string> = {};
  for (const l of lines.slice(1, end)) {
    const m = /^([A-Za-z-]+):\s*(.*)$/.exec(l);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const agents = readdirSync(dir)
  .filter((f) => f.endsWith('.md'))
  .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8'), fm: frontmatter(readFileSync(join(dir, f), 'utf8')) }));
const tools = (fm: Record<string, string>) => (fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean);

describe('agent definitions', () => {
  it('has the five agents of the loop, the three of planning, the one for notes and pentest', () => {
    const names = agents.map((a) => a.fm.name).sort();
    const expected = [...Object.keys(DEFAULTS.debate.profiles.max).filter((k) => k !== 'command'), 'planner', 'docs-critic', 'researcher', 'note-taker', 'pentest'].sort();
    expect(names).toEqual(expected);
    expect(names).toHaveLength(10);
  });

  it.each(agents.map((a) => [a.file, a.fm] as const))('%s: name matches file and model is opus', (file, fm) => {
    expect(fm.name + '.md').toBe(file);
    expect(fm.model).toBe('opus');
  });

  const READ_ONLY = ['critic', 'reviewer-security', 'reviewer-arch', 'judge', 'planner', 'docs-critic', 'researcher', 'note-taker'];
  it.each(READ_ONLY)('%s: read-only tools with StructuredOutput', (name) => {
    const t = tools(agents.find((x) => x.fm.name === name)!.fm);
    expect(t).toContain('StructuredOutput');
    for (const bad of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'Agent', 'AskUserQuestion']) expect(t).not.toContain(bad);
  });

  it('only the researcher is on the internet, and it cannot read files', () => {
    const web = agents.filter((a) => tools(a.fm).some((t) => t.startsWith('Web'))).map((a) => a.fm.name);
    expect(web).toEqual(['researcher']);
    expect(tools(agents.find((a) => a.fm.name === 'researcher')!.fm)).not.toContain('Read');
  });

  it.each(agents.map((a) => [a.file, a.text] as const))('%s: never chooses on its own, asks the owner', (_file, text) => {
    expect(text).toMatch(/you never choose alone/i);
  });

  it('pentest runs interactively, so it asks through AskUserQuestion', () => {
    expect(tools(agents.find((x) => x.fm.name === 'pentest')!.fm)).toContain('AskUserQuestion');
  });
});
