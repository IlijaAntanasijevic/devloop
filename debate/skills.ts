import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentName } from './types.ts';

// skills from the config: a base set per agent, and path patterns (regex) that add skills to the implementer and the critic.
export type SkillsConfig = { base: Partial<Record<AgentName, string[]>>; byPath: { pattern: string; skills: string[] }[] };

// Implementer and critic add skills by path as the diff grows; reviewers keep exactly their base set.
const BY_PATH: AgentName[] = ['implementer', 'critic'];

export function skillNames(cfg: SkillsConfig, agent: AgentName, paths: string[]): string[] {
  const names = new Set(cfg.base[agent] ?? []);
  if (BY_PATH.includes(agent)) {
    for (const p of paths) {
      const path = p.replace(/^\.?\//, '');
      for (const { pattern, skills } of cfg.byPath) if (new RegExp(pattern).test(path)) for (const s of skills) names.add(s);
    }
  }
  return [...names];
}

const PREFIX = 'devloop:';

// `devloop:<name>` lives in the plugin, a bare name in the project's .claude/skills/, so a project skill never shadows a plugin one.
export function skillDir(projectRoot: string, pluginRoot: string, name: string): { dir: string; shown: string } {
  if (name.startsWith(PREFIX)) {
    const dir = join(pluginRoot, 'skills', name.slice(PREFIX.length));
    return { dir, shown: dir };
  }
  return { dir: join(projectRoot, '.claude/skills', name), shown: `.claude/skills/${name}` };
}

// The skill text goes into the first message: `skills:` in agent frontmatter is not preloaded under `--agent`.
export async function skillText(projectRoot: string, pluginRoot: string, names: string[]): Promise<string> {
  const parts = await Promise.all(
    names.map(async (n) => {
      const { dir, shown } = skillDir(projectRoot, pluginRoot, n);
      const body = await readFile(join(dir, 'SKILL.md'), 'utf8');
      return `<skill name="${n}" references="${shown}/references/">\n${body}\n</skill>`;
    }),
  );
  return parts.join('\n\n');
}
