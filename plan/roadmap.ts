// ROADMAP.md: a `## ` heading is a phase; a branch is the name in backticks at the start of a table row or a list item.
import { flat } from './questions.ts';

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

// A section is its heading and everything up to the next `## `.
const split = (text: string) => text.split(/^(?=## )/m);
const isSection = (part: string, heading: string) => part.split('\n')[0].trim() === heading;
const sectionOf = (text: string, heading: string) => split(text).find((p) => isSection(p, heading));
const addLines = (text: string, heading: string, lines: string[]) =>
  `${split(text).map((p) => (isSection(p, heading) ? `${p.trimEnd()}\n${lines.join('\n')}\n\n` : p)).join('').trimEnd()}\n`;

// The row of a branch that goes over code from short debates, and the branches it names.
const GOES_OVER = 'Go over the code of';
export const goOver = (branches: string[]) => `${GOES_OVER} ${branches.map((b) => `\`${b}\``).join(', ')}, built with the short debate: who may do what, the data, errors, and whether the parts fit together. Fix what does not hold`;
export const goesOver = (text: string, branch: string): string[] => {
  const row = text.split('\n').find((l) => l.startsWith(`- \`${branch}\`: ${GOES_OVER} `));
  return row ? [...row.split(', built with')[0].matchAll(/`([^`]+)`/g)].slice(1).map((m) => m[1]) : [];
};

// What a first version leaves for later, with the reason and what should bring it back.
export const NOT_NOW = '## Not now';
export type Later = { what: string; why: string; back: string };
const bold = (what: string) => flat(what).replace(/\*/g, '');
const laterLine = (x: Later) => `- **${bold(x.what)}**: ${flat(x.why)} Back when: ${flat(x.back)}`;
const LATER_LINE = /^- \*\*(.+?)\*\*: (.*?)(?: ?Back when: (.*))?$/;

export const notNow = (text: string): Later[] =>
  (sectionOf(text, NOT_NOW) ?? '').split('\n').flatMap((l) => {
    const m = LATER_LINE.exec(l.trim());
    return m ? [{ what: m[1], why: m[2], back: m[3] ?? '' }] : [];
  });

export function addNotNow(text: string, items: Later[]): string {
  const known = notNow(text).map((x) => x.what);
  const lines = items.filter((x) => !known.includes(bold(x.what))).map(laterLine);
  if (!lines.length) return text;
  return sectionOf(text, NOT_NOW) ? addLines(text, NOT_NOW, lines) : `${text.trimEnd()}\n\n${NOT_NOW}\n\n${lines.join('\n')}\n`;
}

// Without its last item the section goes away too.
export function dropNotNow(text: string, whats: string[]): string {
  const parts = split(text).map((p) => (isSection(p, NOT_NOW) ? p.split('\n').filter((l) => !whats.includes(LATER_LINE.exec(l.trim())?.[1] ?? '')).join('\n') : p));
  return `${parts.filter((p) => !isSection(p, NOT_NOW) || p.split('\n').slice(1).some((l) => l.trim())).join('').trimEnd()}\n`;
}

// The moments the roadmap plans for a look by a person: `- Review after `feat/x`: why`, in the phase of that branch.
export const plannedReviews = (text: string): { phase: string; branch: string; why: string }[] =>
  split(text).flatMap((p) => [...p.matchAll(/^\s*[-*]\s+Review after `([^`\s]+)`:\s*(.+)$/gm)].map((m) => ({ phase: p.split('\n')[0].replace(/^## +/, '').trim(), branch: m[1], why: m[2].trim() })));

// A new branch goes after the last one of the phase that `near` is in, in the same form; otherwise into its own section at the end.
export function addBranch(text: string, near: string, branch: string, content: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => branchOf(l) === near);
  if (at < 0) {
    const row = `- \`${branch}\`: ${content}`;
    const head = text.trimEnd();
    return sectionOf(head, LATER) ? addLines(head, LATER, [row]) : `${head || '# Roadmap'}\n\n${LATER}\n\n${row}\n`;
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
