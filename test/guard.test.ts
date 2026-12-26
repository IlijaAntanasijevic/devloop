import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { check, WRAPPERS } from '../hooks/pentest-guard.mjs';
import { allowed } from '../pentest/check-target.mjs';
import { cleanEnv, write } from './gitrepo.ts';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const pentest = join(plugin, 'pentest');
const tempDir = (prefix: string) => realpathSync(mkdtempSync(join(tmpdir(), prefix)));
const project = tempDir('project-');
const W = WRAPPERS;
const AGENT = 'devloop:pentest';

const bash = (command: unknown, agent: string | undefined = AGENT, wrappers = W) =>
  check({ tool_name: 'Bash', tool_input: { command }, agent_type: agent }, project, DEFAULTS, wrappers);
const file = (tool: string, path: string, key = 'file_path', cfg = DEFAULTS) =>
  check({ tool_name: tool, tool_input: { [key]: path }, agent_type: AGENT }, project, cfg);

// Copies plugin files into a fresh folder with the given name, keeping their relative paths.
function copyPlugin(name: string, files: string[]) {
  const dir = join(tempDir('plugin-'), name);
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    copyFileSync(join(plugin, f), join(dir, f));
  }
  return dir;
}

describe('pentest-guard: Bash for devloop:pentest', () => {
  it('WRAPPERS is the pentest folder of this plugin', () => {
    expect(W).toBe(pentest);
  });

  it.each([
    `${W}/http.sh GET http://localhost:5000/api/me -H "Cookie: a=b"`,
    `${W}/nuclei.sh http://app.localhost`,
    `${W}/http.sh POST http://localhost:5000/api/x -H "Content-Type: application/json" -d '{"a":1}'`,
    `  ${W}/zap-baseline.sh http://localhost:5000  `,
    `${W}/nuclei.sh`,
    `"${W}/http.sh" GET http://localhost`,
    `'${W}/http.sh' GET http://localhost`,
  ])('allows %s', (cmd) => {
    expect(bash(cmd)).toBeNull();
  });

  it.each([
    ['direct curl', 'curl http://evil.com'],
    ['bash -c', 'bash -c "x"'],
    ['semicolon', `${W}/http.sh GET http://localhost; curl evil.com`],
    ['and', `${W}/http.sh GET http://localhost && curl evil.com`],
    ['single ampersand', `${W}/http.sh GET http://localhost & curl evil.com`],
    ['or', `${W}/http.sh GET http://localhost || curl evil.com`],
    ['pipe', `${W}/http.sh GET http://localhost | sh`],
    ['command substitution', `${W}/http.sh GET $(curl evil)`],
    ['backticks', `${W}/http.sh GET \`curl evil\``],
    ['redirect out', `${W}/http.sh GET http://localhost > /etc/x`],
    ['redirect in', `${W}/http.sh GET http://localhost < /etc/passwd`],
    ['subshell', `${W}/http.sh GET (http://localhost)`],
    ['variable', `${W}/http.sh GET $HOME`],
    ['newline', `${W}/http.sh GET http://localhost\ncurl evil.com`],
    ['carriage return', `${W}/http.sh GET http://localhost\rcurl evil.com`],
    ['backslash', `${W}/http.sh GET http://local\\host`],
    ['dotdot', `${W}/../../x.sh`],
    ['dotdot in args', `${W}/http.sh GET http://localhost/../x`],
    ['env wrapper', `/usr/bin/env ${W}/http.sh GET http://localhost`],
    ['env assignment', `X=1 ${W}/http.sh GET http://localhost`],
    ['bash wrapper', `bash ${W}/http.sh GET http://localhost`],
    ['relative path', 'pentest/http.sh GET http://localhost'],
    ['project tools path', 'tools/pentest/http.sh GET http://localhost'],
    ['other dir', `${dirname(W)}/other/http.sh GET http://localhost`],
    ['nested dir', `${W}/sub/http.sh GET http://localhost`],
    ['not a .sh', `${W}/check-target.mjs http://localhost`],
    ['sh suffix glued', `${W}/http.shx GET http://localhost`],
    ['mismatched quotes', `"${W}/http.sh' GET http://localhost`],
    ['empty', ''],
  ])('blocks %s', (_n, cmd) => {
    expect(bash(cmd)).toEqual(expect.any(String));
  });

  it('blocks a missing command', () => {
    expect(bash(undefined)).toEqual(expect.any(String));
  });

  it('a wrappers folder with regex characters is matched literally', () => {
    expect(bash('/a.b/pentest/http.sh GET http://localhost', AGENT, '/a.b/pentest')).toBeNull();
    expect(bash('/axb/pentest/http.sh GET http://localhost', AGENT, '/a.b/pentest')).toEqual(expect.any(String));
  });
});

describe('pentest-guard: Write, Edit and web tools for devloop:pentest', () => {
  it.each(['Write', 'Edit', 'MultiEdit'])('%s: allowed only in pentest.reports (docs/pentest by default)', (tool) => {
    expect(file(tool, 'docs/pentest/2026-11-05-x.md')).toBeNull();
    expect(file(tool, join(project, 'docs/pentest/2026-11-05-x.md'))).toBeNull();
    expect(file(tool, 'docs/pentest/sub/x.md')).toBeNull();
    for (const bad of ['backend/x.cs', 'docs/pentest/../rules.md', '/etc/passwd', 'docs/pentest', 'docs/pentestx/a.md', 'docs/rules.md', '.claude/settings.json', '']) {
      expect(file(tool, bad), bad).toEqual(expect.any(String));
    }
  });

  it('the reports folder comes from the config', () => {
    const cfg = { ...DEFAULTS, pentest: { ...DEFAULTS.pentest, reports: 'security/reports' } };
    expect(file('Write', 'security/reports/x.md', 'file_path', cfg)).toBeNull();
    expect(file('Write', 'docs/pentest/x.md', 'file_path', cfg)).toContain('security/reports');
  });

  it('NotebookEdit uses notebook_path', () => {
    expect(file('NotebookEdit', 'docs/pentest/n.ipynb', 'notebook_path')).toBeNull();
    expect(file('NotebookEdit', 'backend/n.ipynb', 'notebook_path')).toEqual(expect.any(String));
  });

  it('blocks a write with no path at all', () => {
    expect(check({ tool_name: 'Write', tool_input: {}, agent_type: AGENT }, project, DEFAULTS)).toEqual(expect.any(String));
  });

  it.each(['WebFetch', 'WebSearch'])('blocks %s', (tool) => {
    expect(check({ tool_name: tool, tool_input: { url: 'http://localhost' }, agent_type: AGENT }, project, DEFAULTS)).toEqual(expect.any(String));
  });

  it.each(['Read', 'Grep', 'Glob', 'Skill'])('does not interfere with %s', (tool) => {
    expect(check({ tool_name: tool, tool_input: {}, agent_type: AGENT }, project, DEFAULTS)).toBeNull();
  });
});

describe('pentest-guard: other agents are untouched', () => {
  it.each([undefined, '', 'devloop:implementer', 'devloop:critic', 'general-purpose', 'pentest', 'devloop:pentest-x', 'coordino-pentest'])('agent_type %j returns null for everything', (agent) => {
    const ev = (tool_name: string, tool_input: object) => check({ tool_name, tool_input, agent_type: agent }, project, DEFAULTS);
    expect(ev('Bash', { command: 'curl http://evil.com' })).toBeNull();
    expect(ev('Write', { file_path: 'backend/x.cs' })).toBeNull();
    expect(ev('WebFetch', { url: 'http://evil.com' })).toBeNull();
  });

  it('missing agent_type key returns null', () => {
    expect(check({ tool_name: 'Bash', tool_input: { command: 'curl evil' } }, project, DEFAULTS)).toBeNull();
  });
});

describe('pentest-guard.mjs as a hook process', () => {
  const hook = (script: string, event: object, env: object = {}) =>
    spawnSync('node', [script], { input: JSON.stringify(event), env: { ...cleanEnv, CLAUDE_PROJECT_DIR: project, ...env }, cwd: project, encoding: 'utf8' });
  const bad = { tool_name: 'Bash', tool_input: { command: 'curl http://evil.com' }, agent_type: AGENT };
  const good = (wrappers: string) => ({ tool_name: 'Bash', tool_input: { command: `"${wrappers}/http.sh" GET http://localhost` }, agent_type: AGENT });
  const files = ['hooks/pentest-guard.mjs', 'checks/config.mjs'];

  it('exits 2 with a reason on stderr for a blocked call, 0 for an allowed one', () => {
    const script = join(plugin, 'hooks/pentest-guard.mjs');
    const blocked = hook(script, bad);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr.length).toBeGreaterThan(0);
    expect(hook(script, good(W)).status).toBe(0);
  });

  // The script must also block when the plugin path has a space or non-ASCII characters (import.meta.url is percent-encoded).
  it.each(['plain', 'with space', `sala-${String.fromCharCode(0x161)}`])('a copy of the plugin in "%s" blocks and allows its own wrappers', (name) => {
    const dir = copyPlugin(name, files);
    const script = join(dir, 'hooks/pentest-guard.mjs');
    expect(hook(script, bad).status).toBe(2);
    expect(hook(script, good(join(dir, 'pentest'))).status).toBe(0);
    expect(hook(script, good(W)).status).toBe(2);
  });

  it('DEVLOOP_ROOT names the wrappers, whichever copy of the plugin runs the hook', () => {
    const other = copyPlugin('installed', files);
    const script = join(other, 'hooks/pentest-guard.mjs');
    expect(hook(script, good(W), { DEVLOOP_ROOT: plugin }).status).toBe(0);
    expect(hook(script, good(join(other, 'pentest')), { DEVLOOP_ROOT: plugin }).status).toBe(2);
  });

  it('a broken config blocks instead of failing open', () => {
    const dir = tempDir('pentest-bad-');
    write(dir, '.claude/devloop.json', '{ nope');
    const r = hook(join(plugin, 'hooks/pentest-guard.mjs'), good(W), { CLAUDE_PROJECT_DIR: dir });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('devloop.json');
  });
});

describe('allowed() target check', () => {
  it.each([
    'http://localhost', 'http://localhost:5000/api/me', 'https://localhost', 'http://127.0.0.1:5000', 'http://[::1]:5000/x',
    'http://app.localhost', 'http://guests.app.localhost:5173/', 'http://LOCALHOST:5000',
  ])('allows %s', (u) => expect(allowed(u, DEFAULTS.pentest)).toBe(true));

  it.each([
    'http://example.com', 'http://localhost.evil.com', 'http://127.0.0.1.nip.io', 'file:///etc/passwd', 'ftp://localhost',
    'http://evil.com/localhost', 'http://localhost@evil.com', 'http://evil.com#localhost', 'http://evillocalhost', 'http://127.0.0.2',
    'http://0.0.0.0', 'localhost', '', 'not a url', 'javascript:alert(1)', 'http://app.localhost.evil.com',
  ])('rejects %j', (u) => expect(allowed(u, DEFAULTS.pentest)).toBe(false));

  it('takes hosts and suffixes from the config', () => {
    const t = { ...DEFAULTS.pentest, hosts: ['staging.example.com'], suffixes: ['.staging.example.com'] };
    expect(allowed('https://staging.example.com/api', t)).toBe(true);
    expect(allowed('https://app.staging.example.com', t)).toBe(true);
    expect(allowed('http://localhost', t)).toBe(false);
    expect(allowed('https://example.com', t)).toBe(false);
  });
});

describe('check-target.mjs and http.sh as processes', () => {
  const project = tempDir('pentest-');
  const run = (cmd: string, args: string[], cwd = project) => spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 20000, env: cleanEnv });
  const http = (...args: string[]) => run('bash', [join(pentest, 'http.sh'), ...args]);

  it('check-target exits 1 for a disallowed or missing URL and 0 for allowed ones', () => {
    const script = join(pentest, 'check-target.mjs');
    expect(run('node', [script, 'http://evil.com']).status).toBe(1);
    expect(run('node', [script, 'http://localhost', 'http://evil.com']).status).toBe(1);
    expect(run('node', [script]).status).toBe(1);
    expect(run('node', [script, 'http://localhost', 'http://app.localhost']).status).toBe(0);
  });

  it("check-target reads the project's .claude/devloop.json", () => {
    const dir = tempDir('pentest-cfg-');
    write(dir, '.claude/devloop.json', JSON.stringify({ pentest: { hosts: ['staging.example.com'], suffixes: [] } }));
    const script = join(pentest, 'check-target.mjs');
    expect(run('node', [script, 'https://staging.example.com'], dir).status).toBe(0);
    expect(run('node', [script, 'http://localhost'], dir).status).toBe(1);
  });

  it('check-target blocks (does not fail open) from a path with a space', () => {
    const dir = copyPlugin('with space', ['pentest/check-target.mjs', 'checks/config.mjs']);
    expect(run('node', [join(dir, 'pentest/check-target.mjs'), 'http://evil.com']).status).toBe(1);
  });

  it('http.sh rejects a disallowed host before any request', () => {
    const r = http('GET', 'http://evil.com/');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('Cilj nije dozvoljen');
    expect(r.stdout).toBe('');
  });

  it.each([
    ['proxy option', ['GET', 'http://localhost:1/', '--proxy', 'http://evil.com']],
    ['second URL', ['GET', 'http://localhost:1/', 'http://evil.com/']],
    ['resolve option', ['GET', 'http://localhost:1/', '--resolve', 'localhost:1:6.6.6.6']],
    ['short -x', ['GET', 'http://localhost:1/', '-x', 'http://evil.com']],
    ['config file', ['GET', 'http://localhost:1/', '-K', '/etc/passwd']],
    ['option without value', ['GET', 'http://localhost:1/', '-H']],
  ])('http.sh rejects %s', (_n, args) => {
    const r = http(...args);
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/Opcija/);
  });

  it('http.sh rejects an unknown method and too few arguments', () => {
    expect(http('FETCH', 'http://localhost:1/').status).not.toBe(0);
    expect(http('GET').status).not.toBe(0);
    expect(http().status).not.toBe(0);
  });

  it('http.sh with no extra options gets as far as curl (not an empty-array error on old bash)', () => {
    // port 1 on loopback refuses at once; only the shell error matters here
    const r = http('GET', 'http://localhost:1/');
    expect(r.stderr).not.toMatch(/unbound variable/);
  });
});
