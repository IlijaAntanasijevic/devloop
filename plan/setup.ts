// The steps after the documents of a project: the config with the checks and hooks, and the project's own skills. Each also runs on its own from the first screen.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { CONFIG_FILE, loadConfig } from '../checks/config.mjs';
import type { Ctx } from '../debate/loop.ts';
import { git, roadmapOf, works } from '../debate/project.ts';
import type { FullUi, Project } from '../debate/project.ts';
import * as P from '../debate/prompts.ts';
import type { SkillsConfig } from '../debate/skills.ts';
import { setupSchema, skillListSchema, skillTextsSchema } from '../debate/schemas.ts';
import { Stop } from '../debate/types.ts';
import type { Question, SkillPlan } from '../debate/types.ts';
import { copy, mergeConfig, status, validate } from '../init/init.mjs';
import { accepted, changedLines, skillPath, skillProblem } from './documents.ts';
import { planner } from './planning.ts';
import { addWritten, reading } from './project.ts';
import type { ProjectDeps } from './project.ts';
import { writeAll } from './rules.ts';

export const SCRIPT = 'tools/verify.sh';
export const VERIFY = `bash ${SCRIPT}`;

type Setup = { mainBranch: string; check: string; commitTypes: string[]; branch: string; script: string; reasons: string; questions: Question[] };
type Skill = Omit<SkillPlan, 'covers'> & { text: string };
type Place = Pick<Project, 'root' | 'cfg'>;

// What the steps need from the project; tests use real folders.
export type SetupDeps = {
  // What a planner without a shell cannot see: branches, commits and the values that are set.
  facts(): Promise<string>;
  // Whether the verify command is there, is written now from the project's own commands, or comes with the first branch.
  script(): 'exists' | 'write' | 'later';
  check(out: Setup): string | null;
  show(out: Setup): string;
  // Writes the config and the script, then asks about CI and the hooks. Returns the paths it wrote.
  apply(out: Setup): Promise<string[]>;
  commands(): string;
  skillPrefix: string;
  skillFormat: string;
  checkSkills(skills: (SkillPlan | Skill)[], chosen?: SkillPlan[]): string | null;
  showSkills(skills: Skill[]): string;
  applySkills(skills: Skill[]): string[];
};

export async function setUp(c: Ctx, d: ProjectDeps) {
  const w = c.state.planning!.documents!;
  const s = d.setup;
  const out = await reading<Setup>(c, d, { step: 'setup', title: 'The setup', task: P.setup(await s.facts(), VERIFY, s.script()), schema: setupSchema, check: s.check, show: s.show });
  addWritten(w, await s.apply(out!));
  w.draft = undefined;
}

// First the list, so that no text is paid for that the owner would throw away.
export async function writeSkills(c: Ctx, d: ProjectDeps) {
  const w = c.state.planning!.documents!;
  const s = d.setup;
  if (!w.skills) {
    if (w.draft?.step !== 'skill list') {
      w.draft = { step: 'skill list', out: await planner<{ skills: SkillPlan[]; questions: Question[] }>(c, d, P.skillList(s.skillPrefix), skillListSchema, (x) => s.checkSkills(x.skills)) };
      await d.save(c.state);
    }
    const { skills } = w.draft.out as { skills: SkillPlan[] };
    const chosen = skills.length ? await d.pick('Which skills does the project get?', 'Only the lines you leave on are written. The implementer and the critic get a skill when their work touches its paths.', skills.map((x) => ({ label: x.name, detail: `${x.covers} (${x.pattern})`, on: true }))) : [];
    if (chosen === null) throw new Stop('you stopped at the list of skills');
    w.skills = chosen.map((i) => skills[i]);
    w.draft = undefined;
    await d.save(c.state);
  }
  const chosen = w.skills;
  if (chosen.length) {
    const out = await reading<{ skills: Skill[]; questions: Question[] }>(c, d, { step: 'skills', title: 'The skills of the project', task: P.skillTexts(chosen, s.skillFormat), schema: skillTextsSchema, check: (x) => s.checkSkills(x.skills, chosen), show: (x) => s.showSkills(x.skills) });
    addWritten(w, s.applySkills(out!.skills));
  } else d.log('No skills are written.');
  w.draft = w.skills = undefined;
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
const fence = (text: string) => `\`\`\`\n${text.trimEnd()}\n\`\`\``;

export function setupDeps(p: Project, pluginRoot: string, code: boolean, ui: FullUi): SetupDeps {
  const { root } = p;
  const script = () => (p.cfg.verify && p.cfg.verify !== VERIFY) || existsSync(join(root, SCRIPT)) ? 'exists' : code ? 'write' : 'later';
  const verify = () => p.cfg.verify || VERIFY;
  // Only what differs from the config, so that a newer devloop can still bring its defaults.
  const patch = (x: Setup) => {
    const now = p.cfg;
    const types = x.commitTypes.join() === now.git.commitTypes.join() ? {} : { commitTypes: x.commitTypes };
    const form = x.branch === now.git.branch ? {} : { branch: x.branch };
    const gitPart = { ...types, ...form };
    return {
      ...(x.mainBranch !== now.mainBranch && { mainBranch: x.mainBranch }),
      ...(!now.verify && { verify: VERIFY }),
      ...(x.check !== now.check && { check: x.check }),
      ...(Object.keys(gitPart).length && { git: gitPart }),
    };
  };
  const pathsOf = (x: { name: string; pattern: string }[]) => x.map((s) => ({ pattern: s.pattern, skills: [s.name] }));
  const skillFile = (x: Skill) => `${accepted(x.text).trimEnd()}\n`;
  return {
    async facts() {
      const at = async (...args: string[]) => git(root, ...args).catch(() => '');
      const { mainBranch, check, git: g } = p.cfg;
      return [
        `- Branches: ${(await at('branch', '--format=%(refname:short)')).split('\n').filter(Boolean).join(', ') || 'none yet'}; the current one is ${p.branch || mainBranch}.`,
        `- The main branch on the remote: ${(await at('rev-parse', '--abbrev-ref', 'origin/HEAD')) || 'not known'}.`,
        `- Branches in the roadmap: ${roadmapOf(p).flatMap((x) => x.branches).join(', ') || 'none'}.`,
        `- Values that are set now: ${JSON.stringify({ mainBranch, check, commitTypes: g.commitTypes, branch: g.branch })}.`,
        `- The verify command: \`${verify()}\`; it does not change.`,
        `- Last commits:\n${(await at('log', '--format=%s', '-30')).split('\n').filter(Boolean).map((l) => `  - ${l}`).join('\n') || '  - none yet'}`,
      ].join('\n');
    },
    script,
    check(x) {
      try {
        validate(patch(x));
      } catch (e) {
        return (e as Error).message;
      }
      if (!/^[\w./-]+$/.test(x.mainBranch)) return `"${x.mainBranch}" is not the name of a branch.`;
      const lost = roadmapOf(p).flatMap((r) => r.branches).filter((b) => !new RegExp(x.branch).test(b));
      if (lost.length) return `\`branch\` does not match ${lost.join(', ')} from the roadmap.`;
      if (script() === 'write') return x.script.startsWith('#!/usr/bin/env bash\n') ? null : `\`script\` is the whole text of ${SCRIPT} and starts with \`#!/usr/bin/env bash\`.`;
      return x.script.trim() ? '`script` must be empty here.' : null;
    },
    show: (x) =>
      [
        `# ${CONFIG_FILE}`,
        [
          `- main branch: ${x.mainBranch}`,
          `- verify, the full check after every round: ${verify()}${script() === 'later' ? ' (the first branch writes it)' : ''}`,
          `- check, the quick one for the implementer: ${x.check || 'none, verify is used'}`,
          `- commit types: ${x.commitTypes.join(', ') || 'not checked'}`,
          `- form of branch names: ${x.branch || 'not checked'}`,
        ].join('\n'),
        x.reasons.trim(),
        ...(x.script ? [`# ${SCRIPT}`, fence(x.script)] : []),
      ].join('\n\n'),
    async apply(x) {
      mergeConfig(root, patch(x));
      p.cfg = loadConfig(root);
      const written = [CONFIG_FILE];
      if (x.script) {
        mkdirSync(join(root, dirname(SCRIPT)), { recursive: true });
        writeFileSync(join(root, SCRIPT), `${x.script.trimEnd()}\n`);
        chmodSync(join(root, SCRIPT), 0o755);
        written.push(SCRIPT);
      }
      const ci = existsSync(join(root, '.github/workflows/devloop.yml')) || (await ui.ask('Is this project on GitHub, or will it be? Then devloop adds two workflows for pull requests: commit messages, branch names and pinned actions, and SQL migrations that delete data.', { y: 'yes, add them', n: 'no' })) === 'y';
      const files = status(pluginRoot, root, { ci });
      const replace: string[] = [];
      for (const f of files.filter((s) => s.state === 'differs')) {
        const diff = changedLines(readFileSync(join(root, f.path), 'utf8'), readFileSync(f.from, 'utf8'));
        if ((await ui.ask(`${f.path} differs from the one in this devloop. Replace it?\n\n${diff}`, { n: 'no, keep mine', y: 'yes, replace it' })) === 'y') replace.push(f.path);
      }
      copy(pluginRoot, root, { ci, replace: replace as never[] });
      written.push(...files.filter((f) => f.state !== 'differs' || replace.includes(f.path)).map((f) => f.path));
      const hooks = p.cfg.git.hooksPath;
      const now = await git(root, 'config', '--get', 'core.hooksPath').catch(() => '');
      if (now !== hooks && (await ui.ask(`Turn on the git hooks in ${hooks}? They refuse a commit or a push to ${p.cfg.mainBranch} and a commit message in another form, for everybody who works in this copy of the repo.${now ? ` Git now uses ${now}, and the hooks there would stop working.` : ''}`, now ? { n: 'no, keep what is there', y: 'yes, turn them on' } : { y: 'yes, turn them on', n: 'no' })) === 'y') await git(root, 'config', 'core.hooksPath', hooks);
      return written;
    },
    commands: () => `The commands are \`${p.cfg.check || verify()}\` (quick) and \`${verify()}\` (full).${existsSync(join(root, SCRIPT)) || p.cfg.verify !== VERIFY ? '' : ' They do not exist yet, the first branch of the roadmap makes them; say so in README.md.'}`,
    skillPrefix: slug(basename(root)),
    skillFormat: /^## SKILL\.md$[\s\S]*?(?=^## Evals)/m.exec(readFileSync(join(pluginRoot, 'skills/new-skill/references/format.md'), 'utf8'))![0].trim(),
    checkSkills(skills, chosen) {
      for (const s of skills) {
        if (!new RegExp(`^${slug(basename(root))}(-[a-z0-9]+)+$`).test(s.name)) return `"${s.name}" is not a name for a skill here; use ${slug(basename(root))}-<area>.`;
        const problem = 'text' in s ? skillProblem(s) : null;
        if (problem) return problem;
      }
      const names = skills.map((s) => s.name);
      if (new Set(names).size < names.length) return 'Two skills have the same name.';
      if (chosen && chosen.map((s) => s.name).sort().join() !== [...names].sort().join()) return `Return exactly these skills: ${chosen.map((s) => s.name).join(', ')}.`;
      try {
        validate({ skills: { byPath: pathsOf(skills) } } as object);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },
    showSkills: (skills) =>
      skills.map((s) => {
        const before = read(join(root, skillPath(s.name)));
        return [`# ${skillPath(s.name)}`, `Goes to the implementer and the critic for paths like ${s.pattern}${s.always.length ? `, and always to ${s.always.join(', ')}` : ''}.`, before === undefined ? s.text.trimEnd() : fence(changedLines(before, skillFile(s)))].join('\n\n');
      }).join('\n\n'),
    applySkills(skills) {
      writeAll(root, new Map(skills.map((s) => [skillPath(s.name), skillFile(s)])));
      const names = skills.map((s) => s.name);
      const map: SkillsConfig = p.cfg.skills;
      const byPath = [...map.byPath.filter((r) => !r.skills.every((n) => names.includes(n))), ...pathsOf(skills)];
      const agents = [...new Set(skills.flatMap((s) => s.always))];
      const base: Record<string, string[]> = Object.fromEntries(agents.map((a) => [a, [...new Set([...(map.base[a] ?? []), ...skills.filter((s) => s.always.includes(a)).map((s) => s.name)])]]));
      mergeConfig(root, { skills: { byPath, ...(agents.length && { base }) } } as object);
      p.cfg = loadConfig(root);
      return [...skills.map((s) => skillPath(s.name)), CONFIG_FILE];
    },
  };
}

// Without a remote, /security-review compares with this local mark instead. It needs a commit to point to.
export async function markOriginHead({ root, cfg }: Place, ui: FullUi) {
  if (!(await works(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${cfg.mainBranch}`)) || (await works(root, 'remote', 'get-url', 'origin')) || (await works(root, 'rev-parse', '--verify', '--quiet', 'origin/HEAD^{commit}'))) return;
  if ((await ui.ask(`A debate compares the changes with origin/HEAD, and this repo has no remote yet. Let a local mark point to ${cfg.mainBranch} instead? Nothing is sent anywhere.`, { y: 'yes', n: 'no, I do it myself' })) === 'y') await git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/heads/${cfg.mainBranch}`);
}
