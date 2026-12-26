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
  it('has the five agents of the loop plus pentest', () => {
    const names = agents.map((a) => a.fm.name).sort();
    const expected = [...Object.keys(DEFAULTS.debate.effort).filter((k) => k !== 'command'), 'pentest'].sort();
    expect(names).toEqual(expected);
    expect(names).toHaveLength(6);
  });

  it.each(agents.map((a) => [a.file, a.fm] as const))('%s: name matches file and model is opus', (file, fm) => {
    expect(fm.name + '.md').toBe(file);
    expect(fm.model).toBe('opus');
  });

  const READ_ONLY = ['critic', 'reviewer-security', 'reviewer-arch', 'judge'];
  it.each(READ_ONLY)('%s: read-only tools with StructuredOutput', (name) => {
    const t = tools(agents.find((x) => x.fm.name === name)!.fm);
    expect(t).toContain('StructuredOutput');
    for (const bad of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'Agent', 'AskUserQuestion']) expect(t).not.toContain(bad);
  });

  it.each(agents.map((a) => [a.file, a.text] as const))('%s: never chooses on its own, asks the owner', (_file, text) => {
    expect(text).toContain('Ne biraš sam');
  });

  // The plugin is for any project: no Coordino names, domain or decision IDs.
  it.each(agents.map((a) => [a.file, a.text] as const))('%s: nothing project-specific', (_file, text) => {
    expect(text).not.toMatch(/coordino|restoran|docs\/0[1-4]|\b(D|RV|BL-[A-Z]+)-\d/i);
  });

  it('pentest runs interactively, so it asks through AskUserQuestion', () => {
    expect(tools(agents.find((x) => x.fm.name === 'pentest')!.fm)).toContain('AskUserQuestion');
  });
});
