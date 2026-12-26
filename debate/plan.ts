export type Plan = { text: string; paths: string[] };
export type PlanConfig = { sections: string[]; paths: string };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A heading matches by the first word of the configured name, so `## Acceptance` counts for "Acceptance criteria".
const heading = (name: string) => new RegExp(`^${escape(name.split(/\s+/)[0])}(?=\\s|$)`, 'i');

// The plan is markdown with `## ` sections (plan.sections in the config); the paths section lists `- path` lines.
export function parsePlan(text: string, cfg: PlanConfig): Plan {
  const sections = new Map<string, string[]>();
  let current = '';
  for (const line of text.split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) current = h[1];
    else if (current) (sections.get(current) ?? sections.set(current, []).get(current)!).push(line);
  }
  const required = [...new Set([...cfg.sections, cfg.paths])];
  const missing = required.filter((n) => ![...sections.keys()].some((k) => heading(n).test(k)));
  if (missing.length) throw new Error(`The plan is missing sections: ${missing.join(', ')}`);

  const lines = [...sections].find(([k]) => heading(cfg.paths).test(k))![1];
  const paths = lines
    .map((l) => /^\s*[-*]\s+`?([^`\s]+)`?/.exec(l)?.[1])
    .filter((p): p is string => !!p);
  if (!paths.length) throw new Error(`The section ${cfg.paths} lists no paths`);
  return { text, paths };
}
