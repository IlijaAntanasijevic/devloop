import { QUESTIONS_FILE, isTemporary } from '../plan/questions.ts';
import type { OpenQuestion } from '../plan/questions.ts';
import { costText } from './loop.ts';
import { PHASE } from './types.ts';
import type { Finding, RoundLog, State } from './types.ts';
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function findingsTable(f: Finding[]): string {
  if (!f.length) return '_No findings._';
  return ['| ID | Blocks | Rules | Place | Description |', '|---|---|---|---|---|']
    .concat(f.map((x) => `| ${x.id} | ${x.blocking ? 'yes' : 'no'} | ${cell(x.rules.join(', '))} | \`${x.file}:${x.line}\` | ${cell(x.description)} |`))
    .join('\n');
}

function round(r: RoundLog, showCost?: boolean): string {
  const out = [`### ${PHASE[r.phase]}, round ${r.round}`];
  if (r.critic) out.push(`**Critic:** ${r.critic.summary}`, findingsTable(r.critic.findings));
  if (r.security) out.push(`**Security:** ${r.security.summary}`, findingsTable(r.security.findings));
  if (r.arch) out.push(`**Architecture:** ${r.arch.summary}`, findingsTable(r.arch.findings));
  if (r.codeReview) out.push('<details><summary>/code-review</summary>\n\n' + r.codeReview + '\n\n</details>');
  if (r.securityReview) out.push('<details><summary>/security-review</summary>\n\n' + r.securityReview + '\n\n</details>');
  if (r.implementer) {
    out.push(`**Implementer:** ${r.implementer.summary}`);
    if (r.implementer.responses.length)
      out.push(['| ID | Response | Reason |', '|---|---|---|'].concat(r.implementer.responses.map((x) => `| ${x.id} | ${x.status} | ${cell(x.note)} |`)).join('\n'));
  }
  if (r.judge)
    out.push(`**Judge:** ${r.judge.summary}`, ['| ID | Decision | Blocks | Reason |', '|---|---|---|---|'].concat(r.judge.decisions.map((d) => `| ${d.id}${d.duplicateOf ? ` (= ${d.duplicateOf})` : ''} | ${d.verdict} | ${d.blocking ? 'yes' : 'no'} | ${cell(d.reason)} |`)).join('\n'));
  if (r.verify) out.push(`**Verify:** ${r.verify.ok ? 'green' : 'red'}`);
  if (showCost && r.costAfterUsd !== undefined) out.push(`Estimated cost by the end of the round: $${r.costAfterUsd.toFixed(2)}`);
  return out.join('\n\n');
}

// What of the open questions the owner must know at the end: what blocks the merge, what is temporary and what is missing.
export function openText(open: OpenQuestion[]): string[] {
  const line = (e: OpenQuestion) => `- ${e.id} ${e.question} For now: ${e.now}. Files: ${e.files?.join(', ') || 'none'}${e.answer ? ' (answered, but its comment is still in the code)' : ''}`;
  const group = (title: string, of: OpenQuestion[]) => (of.length ? [`${title}\n${of.map(line).join('\n')}`] : []);
  const before = open.filter((e) => e.sensitive || e.answer || e.blocks);
  const rest = open.filter((e) => !before.includes(e));
  return [
    ...group(`NOT READY FOR A PR. These questions need an answer before the merge (on the first screen or in ${QUESTIONS_FILE}):`, before),
    ...group('Temporary, until you answer:', rest.filter(isTemporary)),
    ...group('Left out, until you answer:', rest.filter((e) => !isTemporary(e))),
  ];
}

// What the owner runs after a done debate: decisions that became rules are written down first, then the commit.
export function nextSteps(s: State, planPath: string, rules: string[], commit: { message: string; error: string | null }, open: OpenQuestion[] = []): string {
  const out = openText(open);
  const answered = s.answers.filter((a) => !a.postponed).length;
  if (answered)
    out.push(`Decisions: you answered ${answered} agent question(s) in this debate (report, section "Agent questions and owner answers"). Before the commit, write every answer that adds or changes a rule into the project rules (${rules.join(', ') || 'CLAUDE.md'}), and update the plan ${planPath}.`);
  if (commit.error) out.push(`The proposed message does not pass the check (${commit.error}); fix it before the commit.`);
  const quoted = `'${commit.message.replace(/'/g, `'\\''`)}'`;
  out.push(`Next step${answered ? ', after the decisions are written down' : ''}:\n  git add -A && git commit -m ${quoted}`);
  return out.join('\n\n');
}

// Report for the PR; the owner pastes it.
export function renderReport(s: State, open: OpenQuestion[] = []): string {
  const rejected = s.rounds.filter((r) => r.phase === 'tools').flatMap((r) => r.implementer?.responses ?? []).filter((x) => x.status === 'rejected');
  const owner = s.owner.length
    ? ['| Phase | Round | What | Decision | Note |', '|---|---|---|---|---|'].concat(s.owner.map((o) => `| ${PHASE[o.phase]} | ${o.round} | ${o.id} | ${o.choice} | ${cell(o.note)} |`)).join('\n')
    : '_The owner was not asked anything._';
  const answers = s.answers.length
    ? ['| Phase | Round | Agent | Question | Answer |', '|---|---|---|---|---|'].concat(s.answers.map((a) => `| ${PHASE[a.phase]} | ${a.round} | ${a.agent} | ${cell(a.question)} | ${cell(a.answer)} |`)).join('\n')
    : '_The agents had no questions._';
  return [
    '## Debate report',
    `Branch \`${s.branch}\` · outcome: **${PHASE[s.phase]}**${s.stopReason ? ` (${s.stopReason})` : ''} · profile: ${s.profile}${s.showCost ? ` · estimated cost: ${costText(s)}` : ''}`,
    ...(s.switched ? [`The implementer switched from ${s.switched.from} to opus after critic round ${s.switched.round}, because blocking findings were left.`] : []),
    ...(s.mvp ? ['Short debate of an MVP: without the architecture reviewer, the judge, `/code-review` and `/security-review`. "Finish the review" on the first screen of devloop runs them.'] : []),
    ...(open.length ? ['### Open questions', ...openText(open)] : []),
    ...s.rounds.map((r) => round(r, s.showCost)),
    '### Owner decisions in the terminal',
    owner,
    '### Agent questions and owner answers',
    'An answer that adds or changes a rule goes into the project rules before the merge.',
    answers,
    '### Rejected findings of /code-review and /security-review (the owner decides in the PR)',
    rejected.length ? rejected.map((x) => `- **${x.id}**: ${x.note}`).join('\n') : '_None._',
  ].join('\n\n') + '\n';
}
