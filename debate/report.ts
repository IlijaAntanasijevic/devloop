import { totalCost } from './loop.ts';
import { PHASE } from './types.ts';
import type { Finding, RoundLog, State } from './types.ts';
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function findingsTable(f: Finding[]): string {
  if (!f.length) return '_Nema nalaza._';
  return ['| ID | Blokira | Pravila | Mesto | Opis |', '|---|---|---|---|---|']
    .concat(f.map((x) => `| ${x.id} | ${x.blocking ? 'da' : 'ne'} | ${x.rules.join(', ')} | \`${x.file}:${x.line}\` | ${cell(x.description)} |`))
    .join('\n');
}

function round(r: RoundLog): string {
  const out = [`### ${PHASE[r.phase]}, runda ${r.round}`];
  if (r.critic) out.push(`**Critic:** ${r.critic.summary}`, findingsTable(r.critic.findings));
  if (r.security) out.push(`**Bezbednost:** ${r.security.summary}`, findingsTable(r.security.findings));
  if (r.arch) out.push(`**Arhitektura:** ${r.arch.summary}`, findingsTable(r.arch.findings));
  if (r.codeReview) out.push('<details><summary>/code-review</summary>\n\n' + r.codeReview + '\n\n</details>');
  if (r.securityReview) out.push('<details><summary>/security-review</summary>\n\n' + r.securityReview + '\n\n</details>');
  if (r.implementer) {
    out.push(`**Implementer:** ${r.implementer.summary}`);
    if (r.implementer.responses.length)
      out.push(['| ID | Odgovor | Obrazloženje |', '|---|---|---|'].concat(r.implementer.responses.map((x) => `| ${x.id} | ${x.status === 'fixed' ? 'popravljeno' : 'odbijeno'} | ${cell(x.note)} |`)).join('\n'));
  }
  if (r.judge)
    out.push(`**Sudija:** ${r.judge.summary}`, ['| ID | Odluka | Blokira | Razlog |', '|---|---|---|---|'].concat(r.judge.decisions.map((d) => `| ${d.id}${d.duplicateOf ? ` (= ${d.duplicateOf})` : ''} | ${d.verdict === 'upheld' ? 'stoji' : 'odbačen'} | ${d.blocking ? 'da' : 'ne'} | ${cell(d.reason)} |`)).join('\n'));
  if (r.verify) out.push(`**Verify:** ${r.verify.ok ? 'zeleno' : 'crveno'}`);
  if (r.costAfterUsd !== undefined) out.push(`Procena troška do kraja runde: ${r.costAfterUsd.toFixed(2)} $`);
  return out.join('\n\n');
}

// Report for the PR; the owner pastes it.
export function renderReport(s: State): string {
  const rejected = s.rounds.filter((r) => r.phase === 'tools').flatMap((r) => r.implementer?.responses ?? []).filter((x) => x.status === 'rejected');
  const owner = s.owner.length
    ? ['| Faza | Runda | Šta | Odluka | Napomena |', '|---|---|---|---|---|'].concat(s.owner.map((o) => `| ${PHASE[o.phase]} | ${o.round} | ${o.id} | ${o.choice} | ${cell(o.note)} |`)).join('\n')
    : '_Nije bilo pitanja vlasniku._';
  const answers = s.answers.length
    ? ['| Faza | Runda | Agent | Pitanje | Odgovor |', '|---|---|---|---|---|'].concat(s.answers.map((a) => `| ${PHASE[a.phase]} | ${a.round} | ${a.agent} | ${cell(a.question)} | ${cell(a.answer)} |`)).join('\n')
    : '_Agenti nisu imali pitanja._';
  return [
    '## Debate izveštaj',
    `Grana \`${s.branch}\` · ishod: **${PHASE[s.phase]}**${s.stopReason ? ` (${s.stopReason})` : ''} · procena troška: ${totalCost(s).toFixed(2)} $`,
    ...s.rounds.map(round),
    '### Odluke vlasnika u terminalu',
    owner,
    '### Pitanja agenata i odgovori vlasnika',
    'Odgovor koji dopunjuje ili menja pravilo upisuje se u pravila projekta pre merge-a.',
    answers,
    '### Odbijeni nalazi /code-review i /security-review (odluka vlasnika u PR-u)',
    rejected.length ? rejected.map((x) => `- **${x.id}**: ${x.note}`).join('\n') : '_Nema._',
  ].join('\n\n') + '\n';
}
