import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkWorkflow } from '../checks/actions-pinned.mjs';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import { copy, mergeConfig, status, validate } from '../init/init.mjs';
import { cleanEnv, write } from './gitrepo.ts';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const bin = join(plugin, 'bin/devloop.mjs');
const tempDir = () => realpathSync(mkdtempSync(join(tmpdir(), 'init-')));
const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');
const CHECKS = readdirSync(join(plugin, 'checks')).map((f) => `tools/checks/${f}`);
const HOOKS = readdirSync(join(plugin, 'githooks')).map((f) => `.githooks/${f}`);
const CI = readdirSync(join(plugin, 'ci')).map((f) => `.github/workflows/${f}`);

describe('validate', () => {
  it('accepts known keys with the default types', () => {
    expect(() =>
      validate({
        mainBranch: 'develop',
        verify: 'npm test',
        docs: { rules: ['docs/rules.md'], locked: ['docs/'] },
        skills: { base: { critic: ['shop-backend'] }, byPath: [{ pattern: '^backend/', skills: ['shop-backend'] }] },
        debate: { maxRounds: 5, profile: 'balanced', profiles: { balanced: { judge: { effort: 'xhigh' } } }, keepAwake: false },
        git: { branch: '^feat/.+$' },
      }),
    ).not.toThrow();
  });

  it('rejects an unknown key at any depth, with its path', () => {
    expect(() => validate({ mainbranch: 'main' })).toThrow('mainbranch: unknown key');
    expect(() => validate({ debate: { maxRound: 5 } })).toThrow('debate.maxRound');
    expect(() => validate({ skills: { base: { reviewer: [] } } })).toThrow('skills.base.reviewer');
    expect(() => validate({ toString: 'x' })).toThrow('unknown key');
  });

  it('rejects a wrong type', () => {
    expect(() => validate({ debate: { maxRounds: '5' } })).toThrow('debate.maxRounds: expected a number');
    expect(() => validate({ verify: ['npm test'] })).toThrow('verify: expected a string');
    expect(() => validate({ docs: { rules: 'docs/rules.md' } })).toThrow('docs.rules: expected an array');
    expect(() => validate({ docs: { rules: [1] } })).toThrow('docs.rules');
    expect(() => validate({ docs: 'docs/' })).toThrow('docs: expected an object');
    expect(() => validate([])).toThrow('config: expected an object');
  });

  it('checks byPath entries and compiles their patterns', () => {
    expect(() => validate({ skills: { byPath: {} } })).toThrow('skills.byPath: expected an array');
    expect(() => validate({ skills: { byPath: [{ pattern: '^a/' }] } })).toThrow('skills.byPath[0]');
    expect(() => validate({ skills: { byPath: [{ pattern: '^a/', skills: [] }] } })).toThrow('skills.byPath[0]');
    expect(() => validate({ skills: { byPath: [{ pattern: '^a/', skills: ['x'], extra: 1 }] } })).toThrow('skills.byPath[0]');
    expect(() => validate({ skills: { byPath: [{ pattern: '^a/', skills: ['x'] }, { pattern: '(', skills: ['y'] }] } })).toThrow('skills.byPath[1].pattern: the regex');
  });

  it('compiles git.branch', () => {
    expect(() => validate({ git: { branch: '^(feat/' } })).toThrow('git.branch: the regex');
  });
});

it('questions.later takes only the known ways', () => {
  expect(() => validate({ questions: { later: 'leave-out' } })).not.toThrow();
  expect(() => validate({ questions: { later: 'sometimes' } })).toThrow('questions.later');
});

describe('mergeConfig', () => {
  it('writes only the values the project set', () => {
    const dir = tempDir();
    expect(mergeConfig(dir, { verify: 'npm test' })).toEqual({ verify: 'npm test' });
    expect(read(dir, CONFIG_FILE)).toBe('{\n  "verify": "npm test"\n}\n');
    expect(loadConfig(dir).debate.maxRounds).toBe(3);
  });

  it('merges objects key by key into the existing file; arrays replace', () => {
    const dir = tempDir();
    write(dir, CONFIG_FILE, JSON.stringify({ verify: 'npm test', docs: { rules: ['a.md'], adr: 'docs/adr' } }));
    mergeConfig(dir, { docs: { rules: ['b.md'] }, mainBranch: 'develop' });
    expect(JSON.parse(read(dir, CONFIG_FILE))).toEqual({ verify: 'npm test', docs: { rules: ['b.md'], adr: 'docs/adr' }, mainBranch: 'develop' });
  });

  it('a bad patch or a broken file writes nothing', () => {
    const dir = tempDir();
    write(dir, CONFIG_FILE, '{"verify": "npm test"}');
    expect(() => mergeConfig(dir, { verfy: 'x' })).toThrow('unknown key');
    expect(read(dir, CONFIG_FILE)).toBe('{"verify": "npm test"}');
    write(dir, CONFIG_FILE, '{ broken');
    expect(() => mergeConfig(dir, { verify: 'x' })).toThrow('is not valid JSON');
    expect(read(dir, CONFIG_FILE)).toBe('{ broken');
  });
});

describe('status and copy', () => {
  it('a fresh project gets every check and hook, without CI unless asked', () => {
    const dir = tempDir();
    expect(status(plugin, dir).map((f) => [f.path, f.state])).toEqual([...CHECKS, ...HOOKS].map((p) => [p, 'new']));
    expect(status(plugin, dir, { ci: true }).map((f) => f.path)).toEqual([...CHECKS, ...HOOKS, ...CI]);
    const { written, kept } = copy(plugin, dir);
    expect(written).toEqual([...CHECKS, ...HOOKS, '.gitignore']);
    expect(kept).toEqual([]);
    expect(read(dir, 'tools/checks/config.mjs')).toBe(read(plugin, 'checks/config.mjs'));
    for (const hook of HOOKS) expect(statSync(join(dir, hook)).mode & 0o777).toBe(0o755);
    expect(status(plugin, dir).every((f) => f.state === 'same')).toBe(true);
  });

  it('keeps a differing file unless it is listed in replace', () => {
    const dir = tempDir();
    write(dir, 'tools/checks/commits.mjs', 'own');
    write(dir, '.githooks/pre-push', 'own');
    expect(status(plugin, dir).filter((f) => f.state === 'differs').map((f) => f.path)).toEqual(['tools/checks/commits.mjs', '.githooks/pre-push']);
    const { written, kept } = copy(plugin, dir, { replace: ['.githooks/pre-push'] });
    expect(kept).toEqual(['tools/checks/commits.mjs']);
    expect(written).toContain('.githooks/pre-push');
    expect(read(dir, 'tools/checks/commits.mjs')).toBe('own');
    expect(read(dir, '.githooks/pre-push')).toBe(read(plugin, 'githooks/pre-push'));
  });

  it('replace accepts only files that differ', () => {
    const dir = tempDir();
    expect(() => copy(plugin, dir, { replace: ['tools/checks/commits.mjs'] })).toThrow('--replace');
    expect(() => copy(plugin, dir, { replace: ['nope.txt'] })).toThrow('nope.txt');
  });

  it('puts the hooks into git.hooksPath and CI into .github/workflows', () => {
    const dir = tempDir();
    write(dir, CONFIG_FILE, JSON.stringify({ git: { hooksPath: 'hooks' } }));
    const { written } = copy(plugin, dir, { ci: true });
    expect(written).toContain('hooks/pre-commit');
    expect(written).toContain('.github/workflows/devloop.yml');
    expect(written).not.toContain('.githooks/pre-commit');
  });

  it('adds the debate folder to .gitignore once, keeping what is there', () => {
    const dir = tempDir();
    write(dir, '.gitignore', 'node_modules');
    copy(plugin, dir);
    expect(read(dir, '.gitignore')).toBe('node_modules\n.debate/\n');
    expect(copy(plugin, dir).written).toEqual([]);
    const other = tempDir();
    write(other, '.gitignore', '/.debate\n');
    expect(copy(plugin, other).written).not.toContain('.gitignore');
  });
});

describe('CI templates', () => {
  it.each(CI)('%s pins every action to a SHA', (path) => {
    const file = join(plugin, 'ci', path.split('/').pop()!);
    expect(checkWorkflow(readFileSync(file, 'utf8'))).toEqual([]);
  });
});

describe('devloop CLI', () => {
  const run = (dir: string, args: string[], input = '') =>
    spawnSync(process.execPath, [bin, ...args], { cwd: dir, input, encoding: 'utf8', env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir } });

  it('config merge reads the patch from stdin and prints the file', () => {
    const dir = tempDir();
    const r = run(dir, ['config', 'merge'], '{"verify": "make test"}');
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ verify: 'make test' });
    expect(loadConfig(dir).verify).toBe('make test');
  });

  it('a bad patch fails with a message and no stack', () => {
    const dir = tempDir();
    for (const input of ['{ broken', '{"verfy": "x"}']) {
      const r = run(dir, ['config', 'merge'], input);
      expect(r.status).toBe(1);
      expect(r.stderr).not.toMatch(/\n\s+at /);
    }
  });

  it('init status and init copy with --ci and --replace', () => {
    const dir = tempDir();
    write(dir, '.githooks/pre-push', 'own');
    const s = run(dir, ['init', 'status', '--ci']);
    expect(s.status, s.stderr).toBe(0);
    expect(JSON.parse(s.stdout).find((f: { path: string }) => f.path === '.githooks/pre-push').state).toBe('differs');
    const c = run(dir, ['init', 'copy', '--ci', '--replace', '.githooks/pre-push']);
    expect(c.status, c.stderr).toBe(0);
    expect(JSON.parse(c.stdout).written).toContain('.github/workflows/devloop-migrations.yml');
    expect(read(dir, '.githooks/pre-push')).toBe(read(plugin, 'githooks/pre-push'));
  });

  it('an unknown option fails', () => {
    expect(run(tempDir(), ['init', 'copy', '--force']).status).toBe(1);
  });
});
