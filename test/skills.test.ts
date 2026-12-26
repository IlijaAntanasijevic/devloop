import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { parsePlan } from '../debate/plan.ts';
import { skillNames, skillText } from '../debate/skills.ts';
import type { SkillsConfig } from '../debate/skills.ts';
import { write } from './gitrepo.ts';

const pluginRoot = fileURLToPath(new URL('..', import.meta.url));

// A skill map as a project would write it in .claude/devloop.json.
const CFG: SkillsConfig = {
  base: {
    critic: ['devloop:security-privacy', 'backend-data'],
    'reviewer-security': ['devloop:security-privacy'],
    'reviewer-arch': ['backend-data', 'frontend', 'devloop:quality-ops'],
  },
  byPath: [
    { pattern: '^backend/', skills: ['backend-data', 'devloop:security-privacy'] },
    { pattern: '^frontend/', skills: ['frontend'] },
    { pattern: '^frontend/src/features/canvas/', skills: ['canvas'] },
    { pattern: '(^|/)tests?/', skills: ['devloop:quality-ops'] },
    { pattern: '^\\.github/', skills: ['devloop:quality-ops'] },
  ],
};
const impl = (...paths: string[]) => skillNames(CFG, 'implementer', paths).sort();

describe('skillNames', () => {
  it('maps paths to skills by the configured patterns', () => {
    expect(impl('backend/src/Api/Endpoints/Guests/List.cs')).toEqual(['backend-data', 'devloop:security-privacy']);
    expect(impl('frontend/src/features/guests/List.tsx')).toEqual(['frontend']);
    expect(impl('frontend/src/features/canvas/Stage.tsx')).toEqual(['canvas', 'frontend']);
    expect(impl('.github/workflows/ci.yml')).toEqual(['devloop:quality-ops']);
    expect(impl('backend/tests/X.cs')).toContain('devloop:quality-ops');
  });

  it('unions the skills of several paths and ignores unknown ones', () => {
    expect(impl('frontend/src/features/canvas/Stage.tsx', '.github/workflows/ci.yml', 'README.md')).toEqual(['canvas', 'devloop:quality-ops', 'frontend']);
    expect(impl('README.md')).toEqual([]);
    expect(impl()).toEqual([]);
  });

  it('normalizes a leading ./ or /', () => {
    expect(impl('./.github/x.yml')).toEqual(['devloop:quality-ops']);
    expect(impl('/.github/x.yml')).toEqual(['devloop:quality-ops']);
  });

  it('reviewers ignore paths and keep their base set; the judge has none', () => {
    const paths = ['frontend/src/features/canvas/Stage.tsx', '.github/workflows/ci.yml'];
    expect(skillNames(CFG, 'reviewer-security', paths)).toEqual(['devloop:security-privacy']);
    expect(skillNames(CFG, 'reviewer-arch', paths)).toEqual(skillNames(CFG, 'reviewer-arch', []));
    expect(skillNames(CFG, 'judge', paths)).toEqual([]);
  });

  it('critic has its base set plus path skills', () => {
    expect(skillNames(CFG, 'critic', []).sort()).toEqual(['backend-data', 'devloop:security-privacy']);
    expect(skillNames(CFG, 'critic', ['frontend/src/features/canvas/Stage.tsx']).sort()).toEqual(['backend-data', 'canvas', 'devloop:security-privacy', 'frontend']);
  });

  it('the defaults give the plugin skills by role and nothing by path', () => {
    expect(skillNames(DEFAULTS.skills, 'implementer', ['backend/x.cs'])).toEqual(['devloop:code-quality']);
    expect(skillNames(DEFAULTS.skills, 'critic', ['backend/x.cs']).sort()).toEqual(['devloop:code-quality', 'devloop:security-privacy']);
    expect(skillNames(DEFAULTS.skills, 'reviewer-security', [])).toEqual(['devloop:security-privacy']);
    expect(skillNames(DEFAULTS.skills, 'reviewer-arch', []).sort()).toEqual(['devloop:code-quality', 'devloop:quality-ops']);
    expect(skillNames(DEFAULTS.skills, 'judge', [])).toEqual([]);
  });
});

// Every plugin skill the defaults name exists, so a project without a skills config can run the debate.
describe('default plugin skills', () => {
  const names = [...new Set(Object.values(DEFAULTS.skills.base).flat())];
  it.each(names)('%s has a SKILL.md in the plugin', async (name) => {
    expect(await skillText(pluginRoot, pluginRoot, [name])).toContain(`name: ${name.replace('devloop:', '')}`);
  });
});

describe('skillText', () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'skills-')));
  const plugin = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-')));
  write(project, '.claude/skills/frontend/SKILL.md', 'PROJECT FRONTEND');
  write(plugin, 'skills/quality-ops/SKILL.md', 'PLUGIN QUALITY');
  // A project skill with a plugin skill's bare name does not shadow it.
  write(project, '.claude/skills/quality-ops/SKILL.md', 'PROJECT QUALITY');

  it('reads devloop: skills from the plugin and bare names from the project, in order', async () => {
    const text = await skillText(project, plugin, ['frontend', 'devloop:quality-ops']);
    expect(text).toBe(
      '<skill name="frontend" references=".claude/skills/frontend/references/">\nPROJECT FRONTEND\n</skill>\n\n' +
        `<skill name="devloop:quality-ops" references="${join(plugin, 'skills/quality-ops')}/references/">\nPLUGIN QUALITY\n</skill>`,
    );
  });

  it('empty list gives an empty string; an unknown skill rejects', async () => {
    expect(await skillText(project, plugin, [])).toBe('');
    await expect(skillText(project, plugin, ['nope'])).rejects.toThrow();
    await expect(skillText(project, plugin, ['devloop:nope'])).rejects.toThrow();
  });
});

describe('parsePlan', () => {
  const plan = (paths: string, skip: string[] = []) =>
    [
      ['Rules', '- docs/RULES.md: Orders'],
      ['Acceptance criteria', '- it works'],
      ['Paths', paths],
    ]
      .filter(([h]) => !skip.includes(h))
      .map(([h, b]) => `## ${h}\n\n${b}\n`)
      .join('\n');

  it('extracts paths from backtick and plain list lines', () => {
    const text = plan('- `backend/src/A.cs`\n- frontend/src/b.tsx\n* `.github/workflows/ci.yml` (note)\n\nfree text');
    expect(parsePlan(text, DEFAULTS.plan)).toEqual({ text, paths: ['backend/src/A.cs', 'frontend/src/b.tsx', '.github/workflows/ci.yml'] });
  });

  it.each(DEFAULTS.plan.sections)('missing section %s throws and names it', (h) => {
    expect(() => parsePlan(plan('- a/b.cs', [h]), DEFAULTS.plan)).toThrow(h);
  });

  it('names every missing section', () => {
    expect(() => parsePlan('## Rules\n- x', DEFAULTS.plan)).toThrow(/Acceptance criteria.*Paths/);
  });

  it('a heading matches by its first word, case-insensitively', () => {
    expect(parsePlan('## rules\n- r\n## Acceptance\n- k\n## PATHS of the project\n- a.cs\n', DEFAULTS.plan).paths).toEqual(['a.cs']);
    expect(() => parsePlan('## Rulesets\n- r\n## Acceptance\n- k\n## Paths\n- a.cs\n', DEFAULTS.plan)).toThrow('Rules');
  });

  it('empty paths section throws', () => {
    expect(() => parsePlan(plan('not a single one'), DEFAULTS.plan)).toThrow(/Paths/);
    expect(() => parsePlan(plan(''), DEFAULTS.plan)).toThrow(/Paths/);
  });

  it('paths outside the paths section are not collected', () => {
    const text = '## Rules\n- other/path.cs\n## Acceptance criteria\n- k\n## Paths\n- only/this.cs\n';
    expect(parsePlan(text, DEFAULTS.plan).paths).toEqual(['only/this.cs']);
  });

  it('takes sections and the paths section from the config', () => {
    const cfg = { sections: ['Rules', 'Protection rows', 'Acceptance criteria'], paths: 'Files' };
    expect(() => parsePlan(plan('- a.cs'), cfg)).toThrow(/Protection rows.*Files/);
    expect(parsePlan('## Rules\n- r\n## Protection\n- r\n## Acceptance\n- k\n## Files\n- x/y.ts\n', cfg).paths).toEqual(['x/y.ts']);
  });
});

// Plugin skills: the description is quoted YAML (unquoted it is cut at ` #` or `: `), at most 1024 chars.
const skillsDir = join(pluginRoot, 'skills');
const skills = existsSync(skillsDir) ? readdirSync(skillsDir).filter((d) => existsSync(join(skillsDir, d, 'SKILL.md'))) : [];
describe.skipIf(!skills.length)('skill descriptions', () => {
  const dir = skillsDir;
  it.each(skills)('%s: quoted, no inner " or \\, at most 1024 chars', (name) => {
    const line = readFileSync(join(dir, name, 'SKILL.md'), 'utf8').split('\n').find((l) => l.startsWith('description:'));
    const m = /^description: "([^"\\]*)"$/.exec(line ?? '');
    expect(m, line).not.toBeNull();
    expect(m![1].length).toBeLessThanOrEqual(1024);
  });
});

// Init writes into the project, so only the owner starts it; new-skill may be started by Claude when the owner asks for a skill.
describe.skipIf(!skills.length)('skill frontmatter', () => {
  const head = (name: string) => readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8').split('---')[1];
  it.each(skills)('%s: name matches the folder', (name) => {
    expect(head(name)).toContain(`\nname: ${name}\n`);
  });
  it('only init turns off model invocation', () => {
    expect(head('init')).toContain('\ndisable-model-invocation: true\n');
    expect(head('new-skill')).not.toContain('disable-model-invocation');
  });
});

// Plugin skill evals keep the `claude plugin eval` layout, and trigger.json stays balanced.
describe.skipIf(!skills.length)('skill evals', () => {
  const withEvals = skills.filter((s) => existsSync(join(skillsDir, s, 'evals')));
  it.each(withEvals)('%s: every case has case.yaml, prompt.md and graders', (name) => {
    const dir = join(skillsDir, name, 'evals');
    const cases = readdirSync(dir).filter((c) => !['trigger.json', 'results', '.DS_Store'].includes(c)); // results: local eval runs, not in git
    expect(cases.length).toBeGreaterThanOrEqual(2);
    for (const c of cases) {
      expect(readFileSync(join(dir, c, 'case.yaml'), 'utf8')).toMatch(new RegExp(`^schema_version: "1\\.1"\\nname: ${c}\\n`));
      expect(readFileSync(join(dir, c, 'prompt.md'), 'utf8')).toMatch(/^---\n[\s\S]*?\n---\n\n\S/);
      expect(readdirSync(join(dir, c, 'graders')).length).toBeGreaterThan(0);
    }
  });
  it.each(withEvals)('%s: trigger.json has about 20 queries, half of them should trigger', (name) => {
    const queries: { query: string; should_trigger: boolean }[] = JSON.parse(readFileSync(join(skillsDir, name, 'evals/trigger.json'), 'utf8'));
    expect(queries.length).toBeGreaterThanOrEqual(16);
    expect(queries.filter((q) => q.should_trigger).length).toBe(queries.length / 2);
  });
});
