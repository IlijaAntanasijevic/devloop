// ROADMAP.md: a `## ` heading is a phase; a branch is the name in backticks at the start of a table row or a list item.
export type RoadmapPhase = { name: string; text: string; branches: string[] };

const branchOf = (line: string) => /^\s*(?:\||[-*]|\d+\.)\s*(?:\[[ xX]\]\s*)?`([^`\s]+\/[^`\s]+)`/.exec(line)?.[1];

// `valid` is the project's form of branch names, so a path in backticks is not taken for a branch.
export function parseRoadmap(text: string, valid: (name: string) => boolean): RoadmapPhase[] {
  return text.split(/^(?=## )/m).flatMap((part) => {
    const name = /^## +(.+?)\s*$/m.exec(part)?.[1];
    const branches = part.split('\n').map(branchOf).filter((b): b is string => !!b && valid(b));
    return name && part.startsWith('## ') && branches.length ? [{ name, text: part.trimEnd(), branches: [...new Set(branches)] }] : [];
  });
}

const LATER = '## Later changes';

// A new branch goes after the last one of the phase that `near` is in, in the same form; otherwise into its own section at the end.
export function addBranch(text: string, near: string, branch: string, content: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => branchOf(l) === near);
  if (at < 0) {
    const row = `- \`${branch}\`: ${content}`;
    const head = text.trimEnd();
    return head.includes(`\n${LATER}`) ? `${head}\n${row}\n` : `${head || '# Roadmap'}\n\n${LATER}\n\n${row}\n`;
  }
  let last = at;
  for (let i = at; i < lines.length && !lines[i].startsWith('## '); i++) if (branchOf(lines[i])) last = i;
  const cells = lines[last].split(/(?<!\\)\|/).length - 2;
  const row = lines[last].trimStart().startsWith('|')
    ? `| \`${branch}\` | ${[content.replace(/\|/g, '\\|'), ...Array(Math.max(0, cells - 2)).fill('')].join(' | ')} |`
    : `- \`${branch}\`: ${content}`;
  lines.splice(last + 1, 0, row);
  return lines.join('\n');
}
