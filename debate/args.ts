import { parseArgs } from 'node:util';

// Levels the claude CLI accepts for --effort.
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

export const USAGE = `Usage: devloop debate [options] <plan.md>

Options:
  --profile <name>           Model and effort per agent: economy, balanced or max.
                             Without it: debate.profile from .claude/devloop.json.
  --effort <level>           Effort for every agent in this run (${EFFORT_LEVELS.join(', ')});
                             wins over the profile.
  --security-effort <level>  Effort for reviewer-security and /security-review;
                             wins over --effort.
  --plain                    Text output instead of the full-screen terminal; also
                             used when the input or output is not a terminal.
  -h, --help                 This help.`;

export type Cli = { help: true } | { help: false; plan: string; profile?: string; effort?: Effort; securityEffort?: Effort };

// Throws Error with a readable message on bad input; the caller prints it with USAGE.
export function parseCli(argv: string[]): Cli {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { profile: { type: 'string' }, effort: { type: 'string' }, 'security-effort': { type: 'string' }, plain: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
    });
  } catch {
    throw new Error('Unknown option, or an option without a value.');
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (positionals.length !== 1) throw new Error('Exactly one path to a plan is needed.');
  for (const level of [values.effort, values['security-effort']]) {
    if (level !== undefined && !(EFFORT_LEVELS as readonly string[]).includes(level)) throw new Error(`Unknown effort "${level}".`);
  }
  return {
    help: false,
    plan: positionals[0],
    profile: values.profile,
    effort: values.effort as Effort | undefined,
    securityEffort: values['security-effort'] as Effort | undefined,
  };
}
