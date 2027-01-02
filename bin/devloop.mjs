#!/usr/bin/env node
// devloop                                           full-screen terminal: plan, debate, open questions, last report, config, help
// devloop debate [options] <plan.md>                debate loop for the current feature branch, from inside the project; --help lists the options
// devloop check | devloop verify                    the project's quick and full check: one line after a pass, the end of the output after a failure
// devloop stats [branch]                            cost, tokens and time per agent of a debate
// devloop plan check <plan.md>                      whether a plan can be read and what still blocks its debate, for /devloop:plan
// devloop memory [add|edit|remove]                  the notes every agent gets, of the owner and of the project
// devloop pentest                                   pentest agent, interactive
// devloop init status|copy [--ci] [--replace a,b]   files /devloop:init copies into the project
// devloop config merge < patch.json                 merges a checked patch into .claude/devloop.json
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, projectRoot } from '../checks/config.mjs';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(3);
const cmd = process.argv[2];
const [arg, ...rest] = args;

async function setup() {
  const { copy, mergeConfig, status } = await import('../init/init.mjs');
  if (cmd === 'config') {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    let patch;
    try {
      patch = JSON.parse(raw);
    } catch (e) {
      throw new Error(`the config patch is not valid JSON: ${e.message}`);
    }
    return mergeConfig(projectRoot(), patch);
  }
  const { values } = parseArgs({ args: rest, options: { ci: { type: 'boolean' }, replace: { type: 'string' } } });
  const opts = { ci: values.ci ?? false, replace: values.replace?.split(',').filter(Boolean) ?? [] };
  return arg === 'status' ? status(root, projectRoot(), opts) : copy(root, projectRoot(), opts);
}

// Node runs no .tsx, and no .ts inside node_modules, so these commands are built by `npm install`.
async function built(name) {
  if (existsSync(`${root}/dist/${name}.js`)) return import(`../dist/${name}.js`);
  console.error(`devloop is not built yet. Run this once:\n  cd "${root}" && npm install`);
  process.exit(1);
}

const isTerminal = process.stdin.isTTY && process.stdout.isTTY;

if (isTerminal && (!cmd || (cmd === 'debate' && !args.includes('--plain')))) {
  const { app } = await built('app');
  process.exit(await app(cmd ? args : null, root));
} else if (cmd === 'debate') {
  const { debate } = await built('main');
  process.exit(await debate(args, root));
} else if (cmd === 'check' || cmd === 'verify') {
  const { check } = await built('main');
  process.exit(await check(cmd));
} else if (cmd === 'plan' && arg === 'check' && rest[0]) {
  const { planCheck } = await built('main');
  process.exit(await planCheck(rest[0]));
} else if (cmd === 'stats') {
  const { stats } = await built('main');
  process.exit(await stats(arg));
} else if (cmd === 'memory') {
  const { memory } = await built('main');
  process.exit(await memory(args));
} else if (cmd === 'pentest') {
  const { notesText } = await built('main');
  // The agent learns where the wrappers are; pentest-guard lets its Bash run only those files.
  const wrappers = `The Bash wrappers are in ${root}/pentest/ (http.sh, zap-baseline.sh, zap-api.sh, nuclei.sh). Call them by full path, in quotes if the path has a space.`;
  const claudeArgs = ['--plugin-dir', root, '--agent', 'devloop:pentest', '--effort', loadConfig().pentest.effort, '--append-system-prompt', [wrappers, notesText(projectRoot())].filter(Boolean).join('\n\n')];
  spawn('claude', claudeArgs, { stdio: 'inherit', env: { ...process.env, DEVLOOP_ROOT: root } }).on('close', (code) => process.exit(code ?? 1));
} else if ((cmd === 'init' && (arg === 'status' || arg === 'copy')) || (cmd === 'config' && arg === 'merge')) {
  try {
    console.log(JSON.stringify(await setup(), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
} else {
  console.error('Usage: devloop | devloop debate [options] <plan.md> | devloop check | devloop verify | devloop stats [branch] | devloop plan check <plan.md> | devloop memory [add|edit|remove] | devloop pentest | devloop init status|copy [--ci] [--replace a,b] | devloop config merge < patch.json');
  process.exit(1);
}
