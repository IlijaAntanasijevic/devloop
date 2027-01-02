// Steps 8 to 11 of a project from zero in real folders: only the agents and the owner are scripted.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BODY, agents, branch, keys, none, o, project, read, repo } from './planning.ts';
import { SETUP, START, T, begin, doc, folder, full, prompts, skillText, steps } from './steps.ts';
import type { Ask } from './steps.ts';
import { projectStep } from '../plan/start.ts';
import { commit, git, write } from './gitrepo.ts';

describe('from the roadmap to the first branch', () => {
  it('sets the project up, writes the chosen skills and the start files, and commits everything at once', async () => {
    const dir = folder();
    const name = steps(dir);
    const { result, lists } = await begin(dir);
    expect(result.code).toBe(0);
    const cfg = JSON.parse(read(dir, '.claude/devloop.json'));
    // Only what differs from the defaults is kept.
    expect(cfg).toMatchObject({ verify: 'bash tools/verify.sh', check: 'npm run check', skills: { byPath: [{ pattern: '^src/', skills: [name] }], base: { 'reviewer-security': ['devloop:security-privacy', name] } } });
    expect(cfg.git ?? cfg.mainBranch).toBeUndefined();
    expect(lists[0][0]).toBe('Which skills does the project get?');
    expect(prompts(T.texts)[0]).not.toContain('-screens');
    expect(git(dir, 'config', '--get', 'core.hooksPath').stdout.trim()).toBe('.githooks');
    const files = git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.trim().split('\n');
    expect(files).toEqual(expect.arrayContaining(['CLAUDE.md', 'README.md', `.claude/skills/${name}/SKILL.md`, 'tools/checks/commits.mjs', '.githooks/pre-commit', '.github/workflows/devloop.yml', '.claude/devloop.json', 'ROADMAP.md']));
    expect(git(dir, 'log', '--format=%s').stdout.trim().split('\n')).toHaveLength(1);
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
    const p = await project(dir);
    // On main only the branch is missing for a debate.
    expect(p.problem).toContain('runs only on a feature branch');
    expect(p.missing).toEqual([]);
  });

  it('the plan of the first branch follows, creates the verify command, and opens its debate', async () => {
    const dir = folder();
    steps(dir, { 'planner: shared decisions': { rules: [], records: [], ...none }, [T.draft]: { branch: 'chore/project-skeleton', plan: BODY, open: [], ...none } });
    const { result } = await begin(dir, { asks: [[/Plan the first branch/, 'y']] });
    expect(result).toMatchObject({ code: 0, plan: 'docs/plans/chore/project-skeleton.md' });
    expect(branch(dir)).toBe('chore/project-skeleton');
    expect(prompts(T.draft)[0]).toMatch(/also creates `tools\/verify\.sh`[\s\S]*quick command `npm run check`/);
    expect((await project(dir)).problem).toBeNull();
  });

  it('a skipped step stays on the first screen and can be done on its own', async () => {
    const dir = folder();
    steps(dir);
    await begin(dir, { asks: [[/^The next step is/, 'n']], picks: [] });
    const p = await project(dir);
    expect(p.missing).toEqual(['skills', 'start']);
    expect(p.problem).toContain('choose "Setup"');
    const f = full({});
    const result = await projectStep(p, 'start', o, f.ui);
    expect(result.text).toMatch(/not committed:\n {2}CLAUDE\.md\n {2}README\.md/);
    expect((await project(dir)).missing).toEqual(['skills']);
  });

  it('a stop at the texts of the skills pays for neither the list nor the texts again', async () => {
    const dir = folder();
    const name = steps(dir);
    // What was understood, business, rules, architecture, protections, roadmap and the setup come before.
    const first = await begin(dir, { confirms: [true, true, true, true, true, true, true, null] });
    expect(first.result.text).toContain('Continue the project');
    const again = await begin(dir, { replies: [], picks: [] }, null);
    expect(again.result.code).toBe(0);
    expect(keys().filter((k) => k === T.list || k === T.texts)).toHaveLength(2);
    expect(existsSync(join(dir, `.claude/skills/${name}/SKILL.md`))).toBe(true);
  });

  it('what cannot be used goes back: a branch form without the roadmap, a skill without a head, a long CLAUDE.md', async () => {
    const dir = folder();
    const name = steps(dir, {
      [T.setup]: { ...SETUP, branch: '^x/.+$' },
      [T.texts]: { skills: [{ name: '', pattern: '^src/', always: [], text: '' }], ...none },
      [T.start]: doc({ files: { 'CLAUDE.md': 'x\n'.repeat(100), 'README.md': 'r' } }),
    });
    const good = agents.script[T.texts] as { skills: object[] };
    good.skills = [{ name, pattern: '^src/', always: [], text: 'no head' }];
    agents.script[T.correct] = (_: unknown, n: number) => [SETUP, { skills: [{ name, pattern: '^src/', always: [], text: skillText(name) }], ...none }, START][n];
    await begin(dir);
    expect(prompts(T.correct).map((x) => /cannot use your answer: (.*)/.exec(x)![1])).toEqual([expect.stringContaining('does not match chore/project-skeleton'), expect.stringContaining('the text starts with'), expect.stringContaining('CLAUDE.md has 100 lines')]);
  });

  it('an unfinished project starts over only after a yes', async () => {
    const dir = folder();
    steps(dir);
    await begin(dir, { confirms: [true, null] });
    const no = await begin(dir, { asks: [[/Start over\?/, 'n']] });
    expect(no.result.text).toContain('Nothing changed');
    agents.calls = [];
    await begin(dir, { asks: [[/Start over\?/, 'y']], texts: ['Another app.'] });
    expect(agents.calls[0].req.prompt).toContain('Another app.');
    expect(agents.calls[0].req.prompt).not.toContain('An app for bookings.');
  });
});

describe('the setup of a project with code', () => {
  const script = '#!/usr/bin/env bash\nset -euo pipefail\nnpm test\n';
  const withCode = () => {
    const dir = repo({ language: { documents: 'English', questions: 'English' } });
    write(dir, 'src/a.ts', 'export {};');
    commit(dir, 'feat(app): start');
    return dir;
  };
  const yes: Ask[] = [[/on GitHub/, 'n'], [/Turn on the git hooks/, 'n']];

  it('writes tools/verify.sh from its own commands, and asks before it replaces a changed check', async () => {
    const dir = withCode();
    write(dir, 'tools/checks/commits.mjs', '// mine\n');
    agents.script[T.setup] = { ...SETUP, script };
    const f = full({ asks: [[/commits\.mjs differs/, 'n'], ...yes] });
    await projectStep(await project(dir), 'setup', o, f.ui);
    expect(read(dir, 'tools/verify.sh')).toBe(script);
    expect(statSync(join(dir, 'tools/verify.sh')).mode & 0o111).toBeTruthy();
    expect(read(dir, 'tools/checks/commits.mjs')).toBe('// mine\n');
    expect(existsSync(join(dir, '.github'))).toBe(false);
    expect(read(dir, '.git/config')).not.toContain('hooksPath');
    expect(prompts(T.setup)[0]).toContain('feat(app): start');
  });

  it('a verify command that is set stays', async () => {
    const dir = repo();
    agents.script[T.setup] = SETUP;
    await projectStep(await project(dir), 'setup', o, full({ asks: yes }).ui);
    expect(JSON.parse(read(dir, '.claude/devloop.json')).verify).toBe('true');
    expect(prompts(T.setup)[0]).toContain('the verify command is there already');
  });
});
