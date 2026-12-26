#!/usr/bin/env node
// devloop debate <plan.md>                          debate loop for the current feature branch, from inside the project
// devloop pentest                                   pentest agent, interactive
// devloop init status|copy [--ci] [--replace a,b]   files /devloop:init copies into the project
// devloop config merge < patch.json                 merges a checked patch into .claude/devloop.json
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, projectRoot } from '../checks/config.mjs';

const root = resolve(import.meta.dirname, '..');
const [cmd, arg, ...rest] = process.argv.slice(2);

async function setup() {
  const { copy, mergeConfig, status } = await import('../init/init.mjs');
  if (cmd === 'config') {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    let patch;
    try {
      patch = JSON.parse(raw);
    } catch (e) {
      throw new Error(`izmena konfiga nije ispravan JSON: ${e.message}`);
    }
    return mergeConfig(projectRoot(), patch);
  }
  const { values } = parseArgs({ args: rest, options: { ci: { type: 'boolean' }, replace: { type: 'string' } } });
  const opts = { ci: values.ci ?? false, replace: values.replace?.split(',').filter(Boolean) ?? [] };
  return arg === 'status' ? status(root, projectRoot(), opts) : copy(root, projectRoot(), opts);
}

if (cmd === 'debate' && arg) {
  const { debate } = await import('../debate/main.ts');
  process.exit(await debate(arg, root));
} else if (cmd === 'pentest') {
  // The agent learns where the wrappers are; pentest-guard lets its Bash run only those files.
  const wrappers = `Omotači za Bash su u ${root}/pentest/ (http.sh, zap-baseline.sh, zap-api.sh, nuclei.sh). Pozivaj ih punom putanjom, pod navodnicima ako putanja ima razmak.`;
  const args = ['--plugin-dir', root, '--agent', 'devloop:pentest', '--effort', loadConfig().pentest.effort, '--append-system-prompt', wrappers];
  spawn('claude', args, { stdio: 'inherit', env: { ...process.env, DEVLOOP_ROOT: root } }).on('close', (code) => process.exit(code ?? 1));
} else if ((cmd === 'init' && (arg === 'status' || arg === 'copy')) || (cmd === 'config' && arg === 'merge')) {
  try {
    console.log(JSON.stringify(await setup(), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
} else {
  console.error('Upotreba: devloop debate <plan.md> | devloop pentest | devloop init status|copy [--ci] [--replace a,b] | devloop config merge < izmena.json');
  process.exit(1);
}
