// Conventional Commits and branch names from git.commitTypes and git.branch in the config. One script for CI and the commit-msg hook.
//   --msg-file <path>       commit-msg hook
//   --range <base>..<head>  CI: every non-merge commit of the PR
//   --branch <name>         CI: branch name
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config.mjs';

export function checkSubject(subject, git = loadConfig().git) {
  if (!new RegExp(`^(${git.commitTypes.join('|')})\\([a-z0-9-]+\\)!?: \\S`).test(subject)) return `nije oblik tip(oblast): opis (tipovi: ${git.commitTypes.join(', ')})`;
  // Commit messages are English, like the code, so the history reads the same for everyone.
  if (/[čćšđž]/i.test(subject)) return 'poruka je na engleskom, bez č ć š đ ž';
  return null;
}

export function checkBranch(name, git = loadConfig().git) {
  return new RegExp(git.branch).test(name) ? null : `grana ne odgovara obliku ${git.branch}`;
}

if (import.meta.main) {
  const [mode, value] = process.argv.slice(2);
  const errors = [];
  if (mode === '--msg-file') {
    const subject = readFileSync(value, 'utf8').split('\n')[0];
    // Git's own merge message; merge commits are skipped in CI too.
    if (!subject.startsWith('Merge ')) {
      const e = checkSubject(subject);
      if (e) errors.push(`"${subject}": ${e}`);
    }
  } else if (mode === '--range') {
    const log = execFileSync('git', ['log', '--no-merges', '--format=%h %s', value], { encoding: 'utf8' });
    for (const line of log.split('\n').filter(Boolean)) {
      const [sha, ...rest] = line.split(' ');
      const e = checkSubject(rest.join(' '));
      if (e) errors.push(`${sha} "${rest.join(' ')}": ${e}`);
    }
  } else if (mode === '--branch') {
    const e = checkBranch(value);
    if (e) errors.push(`${value}: ${e}`);
  } else {
    errors.push('upotreba: commits.mjs --msg-file <putanja> | --range <base>..<head> | --branch <ime>');
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
}
