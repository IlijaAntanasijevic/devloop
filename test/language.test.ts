import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { gitEnv } from './gitrepo.ts';

// The plugin is in English and for any project. The plan names the project the tool came from and is removed before the release.
const EXCEPTION = 'docs/IMPLEMENTATION_PLAN.md';

// Written with escapes and one-letter classes, so this file passes its own check.
const RULES: [string, RegExp][] = [
  ['Serbian letter', /[\u010d\u0107\u0161\u0111\u017e]/i],
  ['Serbian word', /\b([n]ije|[n]ema|[s]amo|[a]ko|[k]oji|[k]oja|[k]oje|[p]ravila|[p]ravilo|[v]lasnik|[v]lasnika|[t]reba|[g]rana|[g]rani|[i]zmene|[p]itanje|[p]itanja|[f]ajlovi|[p]rojekat|[p]rojekta|[r]unda|[n]alaz|[n]alazi|[u]potreba)\b/i],
  ['origin project', /[c]oordino|[r]estoran/i],
  ['project rule ID', /\b(D|RV|BL-[A-Z]+)-\d/],
];

export const violations = (text: string) =>
  text.split('\n').flatMap((line, i) => RULES.filter(([, re]) => re.test(line)).map(([name]) => `${i + 1} ${name}: ${line.trim().slice(0, 100)}`));

describe('language and origin', () => {
  it('every file of the repo is in English, without the origin project and its rule IDs', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', env: gitEnv });
    const deleted = spawnSync('git', ['ls-files', '-z', '--deleted'], { cwd: root, encoding: 'utf8', env: gitEnv }).stdout.split('\0');
    const files = r.stdout.split('\0').filter((f) => f && f !== EXCEPTION && !deleted.includes(f));
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((f) => violations(`${f}\n${readFileSync(join(root, f), 'utf8')}`).map((v) => `${f}:${v}`))).toEqual([]);
  });

  it.each([
    ['a letter', 'na\u0161a'], ['a word without such letters', 'to ni' + 'je dobro'], ['the origin project', 'Coor' + 'dino.Api'], ['a decision ID', 'see D' + '-250'], ['a rule ID', 'BL' + '-SEC-10'],
  ])('catches %s', (_n, text) => expect(violations(text)).toHaveLength(1));

  it('lets public IDs and finding IDs through', () => {
    expect(violations('API1:2023 ASVS V8.2.2 CICD-SEC-4 WCAG 2.4.7 C-1 S-2 A-3 CR-1')).toEqual([]);
  });
});
