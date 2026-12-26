import type { Answer, AuthorResponse, Decision, Finding, VerifyResult } from './types.ts';

const json = (v: unknown) => '```json\n' + JSON.stringify(v, null, 2) + '\n```';
const code = (x: string) => `\`${x}\``;
const list = (xs: string[]) => (xs.length ? xs.map(code).join(', ') : 'nema');

type ProjectConfig = { mainBranch: string; verify: string; docs: { rules: string[]; protections: string; adr: string; locked: string[] } };

// What the agents know about the project; their own text stays generic.
export const projectText = (c: ProjectConfig) =>
  [
    `- Glavna grana: ${code(c.mainBranch)}; izmene su prema njoj.`,
    `- Verify (build, lint i testovi): ${code(c.verify)}.`,
    `- Pravila projekta: ${c.docs.rules.length ? list(c.docs.rules) : 'nema posebnih fajlova, pravila su u CLAUDE.md'}.`,
    `- Tabela zaštita (svaki red ima zaštitu: test, lint, ADR ili ops checklist): ${c.docs.protections ? code(c.docs.protections) : 'nema'}.`,
    `- ADR-ovi: ${c.docs.adr ? code(c.docs.adr) : 'nema'}.`,
    `- Zaključane putanje (implementer ih ne menja): ${list(c.docs.locked)}.`,
  ].join('\n');

export const projectBlock = (project: string) => (project ? `## Projekat\n\n${project}` : '');

export const verifyBlock = (v: VerifyResult) =>
  `## Verify: ${v.ok ? 'zeleno' : 'CRVENO'}\n\n\`\`\`text\n${v.output}\n\`\`\``;

export const planBlock = (plan: string) => `## Plan feature-a\n\n${plan}`;
export const skillsBlock = (skills: string) => (skills ? `## Skillovi\n\n${skills}` : '');
export const diffBlock = (diff: string) => `## Izmene prema glavnoj grani\n\n${diff}`;
export const findingsBlock = (title: string, f: Finding[]) => `## ${title}\n\n${json(f)}`;
export const responsesBlock = (r: AuthorResponse[]) => `## Odgovor autora po nalazu\n\n${json(r)}`;
export const decisionsBlock = (d: Decision[]) => `## Odluke sudije\n\n${json(d)}`;
export const ownerBlock = (a: Answer[]) =>
  a.length
    ? '## Odluke vlasnika\n\nVlasnik je odgovorio na pitanja agenata. Odgovor važi za sve agente i ne osporava se kao nalaz; ako je u sukobu sa pravilom projekta, pitaj u `questions`.\n\n' +
      json(a.map(({ agent, question, answer }) => ({ agent, question, answer })))
    : '';

export const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');

// In every task: an open choice becomes a question and the agent stops at it.
const ASK = ' Za svaku nejasnoću i svaki izbor koji plan, pravila projekta ili odluke vlasnika ne rešavaju ne biraš sam: deo koji od njega zavisi ne radiš i vraćaš pitanje u `questions`.';
const VERIFY = 'Na kraju runde pokreni verify komandu iz bloka Projekat. Ne commituj.';

export const PREFLIGHT =
  '# Zadatak\n\nPre ijedne linije koda pročitaj plan ispod i, iz bloka Projekat, pravila, ADR-ove i redove tabele zaštita koje plan dira. Ne piši kod. U `questions` vrati sve nejasnoće i sve izbore koje plan i pravila projekta ne rešavaju; prazno ako ih nema. Vrati JSON po šemi.';
export const IMPLEMENT =
  `# Zadatak\n\nImplementiraj feature po planu iz prve poruke i odlukama vlasnika. ${VERIFY} Vrati JSON po šemi; \`responses\` je prazan.` + ASK;
export const ANSWERED =
  '# Odgovori vlasnika\n\nVlasnik je odgovorio na tvoja pitanja (blok ispod). Nastavi zadatak iz prethodne poruke po tim odgovorima i vrati JSON po šemi za ceo zadatak.';
export const FIX =
  `# Zadatak\n\nPopravi ili argumentovano odbij svaki nalaz ispod; crven verify popravi. ${VERIFY} Vrati JSON po šemi, sa odgovorom za svaki \`id\`.` + ASK;
export const FIX_TOOLS =
  `# Zadatak\n\nIspod su izveštaji ugrađenih \`/code-review\` i \`/security-review\`. Svakom nalazu daj \`id\` (\`CR-<n>\` ili \`SR-<n>\`, redom kako se javljaju) i popravi ga ili argumentovano odbij. ${VERIFY} Vrati JSON po šemi.` + ASK;
export const FIX_VERIFY =
  '# Zadatak\n\nVerify je crven. Popravi ga, pa ponovo pokreni verify komandu iz bloka Projekat. Ne commituj. Vrati JSON po šemi.' + ASK;
export const CRITIC_FIRST =
  '# Zadatak\n\nNapadni implementaciju ispod (implementaciona faza, runda 1). Vrati nalaze kao JSON po šemi.' + ASK;
export const CRITIC_NEXT =
  '# Zadatak\n\nNova runda: implementer je odgovorio na tvoje nalaze i izmenio kod. Proveri popravke i argumente, pa vrati trenutne nalaze kao JSON po šemi.' + ASK;
export const REVIEW_FIRST =
  '# Zadatak\n\nReview faza, runda 1. Pregledaj implementaciju ispod iz svog ugla i vrati nalaze kao JSON po šemi.' + ASK;
export const REVIEW_NEXT =
  '# Zadatak\n\nNova runda review-a: autor je odgovorio, sudija je odlučio, kod je izmenjen. Vrati trenutne nalaze kao JSON po šemi.' + ASK;
export const JUDGE =
  '# Zadatak\n\nOdluči o svakom nalazu ispod (nalazi oba recenzenta, odgovor autora, trenutni kod). Vrati JSON po šemi, sa odlukom za svaki `id`.' + ASK;
