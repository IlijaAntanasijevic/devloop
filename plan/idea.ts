// A change of the idea after the documents are done: what it touches, the exact edits, and one more look by docs-critic.
import { context } from '../debate/loop.ts';
import type { Project } from '../debate/project.ts';
import * as P from '../debate/prompts.ts';
import { affectedSchema, ideaSchema } from '../debate/schemas.ts';
import { Stop } from '../debate/types.ts';
import type { Question, State } from '../debate/types.ts';
import { once } from './planning.ts';
import { lastLook, projectState, reading, stage, tell, write } from './project.ts';
import type { ProjectDeps } from './project.ts';

export function ideaState(o: Parameters<typeof projectState>[1]): State {
  const state = projectState({ small: 'mark', similar: false }, o);
  state.planning!.job = 'idea';
  return state;
}

type Affected = { text: string; built: string[]; questions: Question[] };

// Runs from wherever the saved state stopped.
export async function planIdea(state: State, { root, cfg, roadmap }: Pick<Project, 'root' | 'cfg' | 'roadmap'>, d: ProjectDeps): Promise<void> {
  const c = context(state, [], d, cfg.skills);
  const w = state.planning!.documents!;
  await stage(c, 'tell', () => tell(c, d, root, 'What changes in the idea? Tell it in your own words; you can add as much as you want.', 'What should be different from now on, for whom, and why. For example a new role, a flow that works differently, or something that goes away.'));
  await stage(c, 'affected', async () => {
    const known = roadmap.flatMap((x) => x.branches);
    const check = (x: Affected) => {
      const unknown = x.built.filter((b) => !known.includes(b));
      return !x.text.trim() ? '`text` is empty.' : unknown.length ? `\`built\` names ${unknown.join(', ')}, which the roadmap does not have.` : null;
    };
    const out = await reading<Affected>(c, d, { step: 'affected', title: 'What the change touches', task: P.affected(d.built()), schema: affectedSchema, check, show: (x) => x.text });
    Object.assign(w, { affected: out!.text, merged: out!.built, draft: undefined });
  });
  // Git cannot always tell, for example after a squash merge, so the owner says it.
  await once(c, 'merged', async () => {
    const merged: string[] = [];
    const open: string[] = [];
    for (const b of w.merged!) {
      const a = await d.ask(`The change touches the code of ${b}. Is that branch merged into ${cfg.mainBranch}?`, { m: 'yes, merged: the change becomes a new branch in the roadmap', o: 'built, not merged yet: a short debate changes it', n: 'not built yet: only its plan changes' });
      if (a !== 'n') (a === 'm' ? merged : open).push(b);
    }
    const problem = open.length > 1 ? `${open.join(' and ')} are both built and not merged, and a short debate changes one branch. Merge one of them first` : open.length ? d.debateProblem(open[0]) : null;
    if (problem) throw new Stop(problem);
    Object.assign(w, { merged, unmerged: open[0] });
  });
  await stage(c, 'edits', async () => {
    const out = await write(c, d, 'idea', P.join(P.edits(w.merged!, w.unmerged ?? ''), P.affectedBlock(w.affected!)), ideaSchema);
    Object.assign(w, { code: out!.code, sensitive: out!.sensitive });
  });
  await lastLook(c, d, 1, P.affectedBlock(w.affected!));
  state.phase = 'done';
  await d.save(state);
}
