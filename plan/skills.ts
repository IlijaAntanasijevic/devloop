// After a debate in the first phase of the roadmap: the project's skills were written before the code, so they are compared with it, and can be tested.
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { context } from '../debate/loop.ts';
import type { Ctx } from '../debate/loop.ts';
import { projectSkills } from '../debate/project.ts';
import type { FullUi, Project, RunOptions } from '../debate/project.ts';
import * as P from '../debate/prompts.ts';
import { documentsSchema, skillTestsSchema } from '../debate/schemas.ts';
import { Pause, Stop } from '../debate/types.ts';
import type { Question } from '../debate/types.ts';
import { skillPath } from './documents.ts';
import { changeState, reading, write } from './project.ts';
import type { ProjectDeps } from './project.ts';
import { writeAll } from './rules.ts';
import { optionsOf, planningModel } from './run.ts';
import { withProjectDeps } from './start.ts';

type Case = { skill: string; name: string; expected: string; prompt: string; graders: { name: string; text: string }[] };

// What is said after the report, or empty. A problem here never changes the result of the debate.
export async function matchSkills(p: Project, branch: string, o: RunOptions, ui: FullUi): Promise<string> {
  const names = projectSkills(p);
  if (!names.length || !p.roadmap[0]?.branches.includes(branch)) return '';
  if ((await ui.ask(`The debate of ${branch} is done. Compare the skills of the project with its code? They were written before it: ${names.join(', ')}. That is one call of the planner, and more if it has questions.`, { y: 'yes', n: 'not now' })) !== 'y') return '';
  const state = changeState(optionsOf(p, o, planningModel(p)));
  Object.assign(state.planning!, { job: 'step', task: 'Project skills' });
  try {
    return await withProjectDeps(p, state, o, ui, () => {}, async (d) => {
      const c = context(state, [], d, p.cfg.skills);
      const skills = `## The skills\n\n${names.map((n) => `- \`${skillPath(n)}\``).join('\n')}`;
      const out = await write(c, d, 'skills', P.join(P.SKILL_UPDATE, skills, P.filesBlock(await d.changedPaths())), documentsSchema);
      const said = out ? `The skills follow the code now: ${[...new Set(out.changes.map((x) => x.file))].join(', ')}. They belong to this branch and are not committed.` : 'The skills of the project fit the code.';
      return `${said}${await testSkills(c, d, p, names, ui)}`;
    });
  } catch (e) {
    if (e instanceof Stop || e instanceof Pause) return `The skills were not compared to the end: ${e.message}.`;
    throw e;
  }
}

const CASES = 2;
// Each case runs once with the skills and once without them.
const ARMS = 2;
// shortcut: a fixed ceiling per skill, make it a setting when somebody needs another one.
const MAX_USD = 2;
const FULL = 90;

async function testSkills(c: Ctx, d: ProjectDeps, p: Project, names: string[], ui: FullUi): Promise<string> {
  const runs = names.length * CASES * ARMS;
  const ceiling = names.length * MAX_USD;
  if ((await ui.ask(`Test the skills too? The planner writes ${names.length * CASES} tasks, ${CASES} per skill, and you read them. Then Claude does each one in a copy of this project, once with the skills and once without: ${runs} runs, and a small model judges the results. It stops at about $${ceiling}.`, { n: 'no', y: 'yes, write the tasks' })) !== 'y') return '';
  const check = ({ cases }: { cases: Case[] }) => {
    const bad = cases.find((x) => !names.includes(x.skill) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(x.name) || !x.prompt.trim() || !x.graders.length);
    if (bad) return `The case "${bad.name}" needs one of the skills ${names.join(', ')}, a name in small letters and hyphens, a prompt and a grader.`;
    const ids = cases.map((x) => x.name);
    return cases.length !== names.length * CASES ? `Return ${CASES} cases for each skill.` : new Set(ids).size < ids.length ? 'Two cases have the same name.' : null;
  };
  const show = ({ cases }: { cases: Case[] }) => cases.map((x) => `# ${x.skill}: ${x.name}\n\n${x.prompt}\n\nA good result: ${x.expected}\n\n${x.graders.map((g) => `- ${g.text}`).join('\n')}`).join('\n\n');
  const out = (await reading<{ cases: Case[]; questions: Question[] }>(c, d, { step: 'skill tests', title: 'The tasks for the skills', task: P.skillTests(names), schema: skillTestsSchema, check, show }))!;
  for (const n of names) writeAll(p.root, caseFiles(`.claude/skills/${n}/evals`, out.cases.filter((x) => x.skill === n)));
  const limits = d.limits();
  if ([limits.fiveHour, limits.weekly].some((w) => w && w.resetsAt > Date.now() && w.percent >= FULL)) return `\nThe tasks are in the folders \`evals\` of the skills. They did not run, because the usage limit is almost reached.`;
  ui.log(`The tests run: ${runs} runs. This can take several minutes.`);
  const { model } = c.state.agents.planner!;
  return `\n${await runTests(p, names, out.cases, model, ceiling)}`;
}

const indented = (text: string) => text.trim().split('\n').map((l) => `  ${l}`).join('\n');

// `scaffold` is a script that prepares the folder of a run; it holds a path of this computer, so the files in git do not have it.
export function caseFiles(dir: string, cases: Case[], scaffold = ''): Map<string, string> {
  return new Map(cases.flatMap((x): [string, string][] => [
    [`${dir}/${x.name}/case.yaml`, `schema_version: "1.1"\nname: ${x.name}\nexpected_outcome: |\n${indented(x.expected)}\n${scaffold && 'context:\n  scaffold_script: scaffold.sh\n'}`],
    ...(scaffold ? [[`${dir}/${x.name}/scaffold.sh`, `#!/usr/bin/env bash\nset -euo pipefail\n${scaffold}\n`] as [string, string]] : []),
    [`${dir}/${x.name}/prompt.md`, `---\nmax_turns: 30\ntimeout_seconds: 900\nallowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]\n---\n\n${x.prompt.trim()}\n`],
    ...x.graders.map((g, i): [string, string] => [`${dir}/${x.name}/graders/${String(i + 1).padStart(2, '0')}-${g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.md`, `---\ntype: llm\nfocus: trace\nweight: 1\n---\n\n${g.text.trim()}\n`]),
  ]));
}

type Result = { costUsd: number; partial: boolean; cases: { arms: Record<string, { error?: string }[]>; aggregates: { score: number; scoreWithout?: number } }[]; aggregates: { casesTotal: number; casesPassed: number } };

// A run that did not start has the score 0 too, so its error is said instead of a result.
export function testResult({ cases, aggregates: a, costUsd, partial }: Result, path: string): string {
  const error = cases.flatMap((x) => Object.values(x.arms).flat()).find((r) => r.error)?.error;
  if (error) return `The tests of the skills have no result, because a run failed: ${error.trim().slice(0, 300)}. They cost $${costUsd.toFixed(2)}. Details: ${path}`;
  const mean = (of: (x: Result['cases'][number]) => number) => (cases.reduce((n, x) => n + of(x), 0) / cases.length).toFixed(2);
  return `Tests of the skills: ${a.casesPassed} of ${a.casesTotal} tasks passed, score ${mean((x) => x.aggregates.score)}, without the skills ${mean((x) => x.aggregates.scoreWithout ?? 0)}, $${costUsd.toFixed(2)}${partial ? ', stopped before the end' : ''}. Details: ${path}`;
}

// A skill alone in its folder is not loaded by `claude plugin eval`, so the skills go into a plugin made only for the run.
async function runTests(p: Project, names: string[], cases: Case[], model: string, ceiling: number): Promise<string> {
  const dir = join(p.root, p.cfg.debate.dir, 'skill-tests');
  rmSync(dir, { recursive: true, force: true });
  const from = `'${p.root.replaceAll("'", `'\\''`)}'`;
  const scaffold = `(cd ${from} && git ls-files -z --cached --others --exclude-standard -- . ':!.claude/skills' | tar --null -T - -cf -) | tar -xf -`;
  writeAll(dir, new Map([['.claude-plugin/plugin.json', `${JSON.stringify({ name: 'project-skills', version: '0.0.1', description: 'The skills of this project, for their tests' })}\n`], ...caseFiles('evals', cases, scaffold)]));
  for (const n of names) {
    const to = join(dir, 'skills', n, 'SKILL.md');
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(p.root, skillPath(n)), to);
  }
  const json = join(dir, 'result.json');
  const args = ['plugin', 'eval', dir, '--trust-plugin', '--no-publish', '--scaffold', '--allow-tools', 'Write', 'Edit', 'Bash', '--runs', '1', '--ablation', 'with-without', '--model', model, '--max-cost-usd', String(ceiling), '--json', json];
  // A score under the threshold is also an exit code, so the result file decides.
  const printed = await new Promise<string>((done) => void execFile('claude', args, { cwd: dir, maxBuffer: 64 << 20 }, (_, stdout, stderr) => done(`${stdout}\n${stderr}`.trim())));
  try {
    return testResult(JSON.parse(readFileSync(json, 'utf8')), json);
  } catch {
    writeFileSync(join(dir, 'output.txt'), printed);
    return `The tests did not run to the end: ${printed.slice(-300)}\nThe whole output: ${join(dir, 'output.txt')}`;
  }
}
