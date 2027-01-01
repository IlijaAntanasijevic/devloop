import { mkdtempSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../checks/config.mjs';
import { changedLines, pageHtml } from '../plan/documents.ts';
import { copyInput, hasCode, pathOf, survey } from '../plan/sources.ts';
import { commit, tempRepo, write } from './gitrepo.ts';

const generated = DEFAULTS.debate.diffExclude;
const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'sources-')));

describe('the folders of an old project', () => {
  it('a small one is one line; a large one is offered as its subfolders, with the files next to them', async () => {
    const dir = folder();
    write(dir, 'README.md', 'r'.repeat(400));
    write(dir, 'small/deep/a.ts', 'a'.repeat(4000));
    write(dir, 'big/index.ts', 'i'.repeat(4000));
    write(dir, 'big/one/a.ts', 'a'.repeat(200_000));
    write(dir, 'big/two/b.ts', 'b'.repeat(100_000));
    expect(await survey(dir, generated)).toEqual([
      { glob: '*', paths: ['README.md'], files: 1, tokens: 100 },
      { glob: 'big/*', paths: ['big/index.ts'], files: 1, tokens: 1000 },
      { glob: 'big/one/**', paths: ['big/one/**'], files: 1, tokens: 50_000 },
      { glob: 'big/two/**', paths: ['big/two/**'], files: 1, tokens: 25_000 },
      { glob: 'small/**', paths: ['small/**'], files: 1, tokens: 1000 },
    ]);
  });

  it('without git installed packages and built files are left out, and always secrets, pictures and generated files', async () => {
    const dir = folder();
    for (const f of ['node_modules/x/i.js', 'dist/a.js', 'src/.env.local', 'src/key.pem', 'src/logo.png', 'package-lock.json', 'src/a.ts']) write(dir, f, 'x');
    expect(await survey(dir, generated)).toEqual([{ glob: 'src/**', paths: ['src/**'], files: 1, tokens: 0 }]);
  });

  it('with git it goes by what git ignores, so a tracked bin folder counts', async () => {
    const dir = tempRepo('sources-');
    write(dir, '.gitignore', 'tmp/\n');
    write(dir, 'tmp/a.ts', 'x');
    write(dir, 'bin/run.mjs', 'x');
    commit(dir, 'feat(app): start');
    expect((await survey(dir, generated)).map((p) => p.glob)).toEqual(['*', 'bin/**']);
  });

  it('documents and settings alone are not code', async () => {
    const dir = folder();
    for (const f of ['README.md', 'docs/a.md', '.claude/devloop.json', '.gitignore', 'notes.txt']) write(dir, f, 'x');
    expect(await hasCode(dir, generated)).toBe(false);
    write(dir, 'package.json', '{}');
    expect(await hasCode(dir, generated)).toBe(true);
  });
});

describe('a path the owner typed or dropped', () => {
  it.each([
    ['notes.md', '/p/notes.md'], ['/a/b.pdf ', '/a/b.pdf'], ['/a/my\\ notes.md', '/a/my notes.md'], ["'/a/my notes.md'", '/a/my notes.md'], ['~/n.md', join(homedir(), 'n.md')], ['~x', '/p/~x'],
  ])('%s', (typed, path) => expect(pathOf(typed, '/p')).toBe(path));
});

it('a copied file never replaces another one with the same name', () => {
  const [from, root] = [folder(), folder()];
  write(from, 'a/notes.md', 'one');
  write(from, 'b/notes.md', 'two');
  expect(copyInput(root, join(from, 'a/notes.md'))).toBe('docs/input/notes.md');
  expect(copyInput(root, join(from, 'b/notes.md'))).toBe('docs/input/notes-2.md');
  expect(copyInput(root, join(from, 'a/notes.md'))).toBe('docs/input/notes.md');
});

it('a difference shows the changed lines with one line around them', () => {
  expect(changedLines('a\nb\nc\nd\ne', 'a\nb\nX\nd\ne')).toBe('  b\n- c\n+ X\n  d');
});

it('the title of the design page cannot become markup', () => {
  const html = pageHtml({ lang: 'en"><script>', title: '</title><script>', css: '', body: 'b', script: 'bad()' }, false);
  expect(html).not.toContain('<script>');
  expect(html).not.toContain('bad()');
});
