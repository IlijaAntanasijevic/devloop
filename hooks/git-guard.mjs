// PreToolUse hook for Bash from the plugin's hooks.json, for every Claude session and agent where devloop is enabled.
// It works with the defaults even without .claude/devloop.json. Without branch protection on the remote,
// this and the git hooks are what keep the main branch clean. Exit 2 blocks the call and shows stderr to Claude.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';

export const IMPLEMENTER = 'devloop:implementer';

// Git commands the debate implementer may not run: the owner commits and owns the branch.
// claude.ts builds its --disallowedTools from this list; this hook also catches forms the prefix rules miss (`git -C . commit`).
export const IMPLEMENTER_GIT_DENY = ['commit', 'push', 'checkout', 'switch', 'reset', 'restore', 'clean', 'stash', 'rebase', 'merge', 'branch', 'tag'];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mainRef = (main) => new RegExp(`^(\\+?(\\S*:)?(refs\\/)?(heads\\/)?${escape(main)})$`);

function tokens(segment) {
  return (segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^(["'])(.*)\1$/, '$2'));
}

const into = (dir, path) => resolve(dir, path.replace(/^~(?=\/|$)/, homedir()));

// The rules of the repo the command runs in: the session can be open in a folder above it.
function configFor(dir) {
  try {
    const root = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!existsSync(join(root, CONFIG_FILE))) return loadConfig();
    dir = root;
  } catch {
    return loadConfig();
  }
  return loadConfig(dir);
}

// Splits `git [-C dir] [-c k=v] <sub> args` out of one shell segment.
function gitCall(words, cwd) {
  const at = words.findIndex((w) => w === 'git' || w.endsWith('/git'));
  if (at < 0) return null;
  let dir = cwd;
  const config = [];
  for (let i = at + 1; i < words.length; i++) {
    if (words[i] === '-C') dir = into(dir, words[++i] ?? '');
    else if (words[i] === '-c') config.push(words[++i] ?? '');
    else if (!words[i].startsWith('-')) return { sub: words[i], args: words.slice(i + 1), dir, config };
  }
  return null;
}

// Only `git config core.hooksPath <git.hooksPath>` passes; unsetting or pointing elsewhere turns the git hooks off.
// shortcut: env GIT_CONFIG_* and direct edits of .git/config are not caught; the guard is a seatbelt, not a sandbox.
function changesHooksPath({ sub, args, config }, hooksPath) {
  if (config.some((c) => /^core\.hookspath=/i.test(c) && c.split('=')[1] !== hooksPath)) return true;
  const at = args.findIndex((a) => /^core\.hookspath$/i.test(a));
  const read = args.some((a) => ['--get', '--get-all', '--list', '-l'].includes(a));
  return sub === 'config' && at >= 0 && !read && (args[at + 1] !== hooksPath || args.some((a) => a.startsWith('--unset')));
}

function currentBranch(dir) {
  try {
    // No commit yet: the repo's first commit may land on main, as in the pre-commit git hook.
    execFileSync('git', ['-C', dir, 'rev-parse', '-q', '--verify', 'HEAD'], { stdio: 'ignore' });
    return execFileSync('git', ['-C', dir, 'branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

// `fixed` replaces the project's config in tests.
export function check(event, branchOf = currentBranch, fixed) {
  const { tool_name: tool, tool_input: input = {}, agent_type: agent } = event;
  let { cwd = process.cwd() } = event;
  if (tool !== 'Bash') return null;
  const cmd = String(input.command ?? '');
  if (/\bgh\s+pr\s+merge\b/.test(cmd)) return 'Only the owner merges a PR.';
  for (const segment of cmd.split(/&&|\|\||[;|\n]/)) {
    const words = tokens(segment.replace(/^[\s({]+|[\s)}]+$/g, ''));
    // shortcut: a folder in a variable (`cd "$DIR"`) is not followed; then the session's config counts.
    if (words[0] === 'cd') cwd = into(cwd, words[1] ?? '~');
    const git = gitCall(words, cwd);
    if (!git) continue;
    const { sub, args, dir } = git;
    const cfg = fixed ?? configFor(dir);
    const main = cfg.mainBranch;
    if (changesHooksPath(git, cfg.git.hooksPath)) return 'Changing core.hooksPath is not allowed; the git hooks protect the main branch.';
    if (agent === IMPLEMENTER && IMPLEMENTER_GIT_DENY.includes(sub)) return `The implementer does not run git ${sub}; commits and branches belong to the owner.`;
    if (sub === 'commit' || sub === 'push') {
      // `git commit -n` is --no-verify; for push -n is a dry run and harmless. Git also accepts abbreviations like --no-verif.
      if (args.some((a) => a.length >= 7 && '--no-verify'.startsWith(a)) || (sub === 'commit' && args.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)))) return 'Skipping git hooks is not allowed.';
    }
    if (sub === 'commit' && branchOf(dir) === main) return `No commits on the ${main} branch; create a feature branch.`;
    if (sub === 'push') {
      const refs = args.filter((a) => !a.startsWith('-')).slice(1);
      if (args.some((a) => a === '--all' || a === '--mirror') || refs.some((r) => mainRef(main).test(r))) return `No push to ${main}; it goes through a PR.`;
      if (((!refs.length && !args.includes('--tags')) || refs.some((r) => r === 'HEAD' || r === '@')) && branchOf(dir) === main) return `No push to ${main}; it goes through a PR.`;
    }
  }
  return null;
}

if (import.meta.main) {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let reason;
  try {
    reason = check(JSON.parse(raw));
  } catch (e) {
    // A broken config blocks instead of letting every git command through.
    reason = `devloop git-guard: ${e.message}`;
  }
  if (reason) {
    console.error(reason);
    process.exit(2);
  }
}
