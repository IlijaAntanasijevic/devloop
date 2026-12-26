# devloop

Claude Code plugin za bilo koji projekat: debate loop (implementer, critic, dva recenzenta, sudija), pentest agent i git zaštita glavne grane. Nastao je iz alata Coordino v2; Coordino zadržava svoje kopije i ovaj plugin ne koristi.

## Instalacija

Jednom, za komandu `devloop` (Node 24 ili noviji):

```bash
cd ~/Documents/devloop && npm install && npm link
```

U projektu, da skillovi, agenti i hookovi rade i u običnim Claude sesijama tog projekta:

```bash
claude plugin marketplace add ~/Documents/devloop --scope project
claude plugin install devloop@devloop --scope project
```

Plugin uključuj po projektu. Uključen globalno (`--scope user`), njegov git-guard radi u svakom projektu, pa u Coordino-u pored Coordino-ovog. `devloop debate` i `devloop pentest` rade i bez instalacije, jer same učitavaju plugin kroz `--plugin-dir`.

Posle instalacije, u Claude sesiji projekta: `/devloop:init`.

## Komande

- `/devloop:init`: pregleda projekat, pita za vrednosti konfiga i upisuje `.claude/devloop.json`, kopira provere u `tools/checks/` i git hookove u `.githooks/`, a po izboru i CI workflow i `tools/verify.sh`. Pokreće ga samo vlasnik, prvi put i posle nove verzije plugina; kod fajla koji se razlikuje pokaže razliku i pita.
- `/devloop:new-skill`: nov skill projekta (pravila, checklist, tipične greške, primer, evals i `trigger.json`) kroz skill-creator, koji mora biti instaliran; dodaje ga u mapu skillova uz potvrdu.
- `devloop debate <plan.md>`: debate loop za trenutnu feature granu, iz foldera projekta. Plan je markdown sa sekcijama iz `plan.sections`; u sekciji putanja su redovi `- putanja`. Stanje i izveštaj su u `<debate.dir>/<grana>/`; izveštaj se lepi u PR.
- `devloop pentest`: interaktivni pentest agent nad ciljem sa liste `pentest.hosts` i `pentest.suffixes`.
- `devloop init status|copy [--ci] [--replace a,b]` i `devloop config merge < izmena.json`: mehanika init-a i new-skill-a; skillovi ih zovu sami.

## Konfig `.claude/devloop.json`

Sva polja su opciona. Vrednosti procesa imaju podrazumevane vrednosti (iz Coordino-a); vrednosti projekta ih nemaju i postavlja ih init. Fajl čuva samo ono što je projekat postavio, pa nova verzija plugina donosi nove podrazumevane vrednosti; `config merge` odbija nepoznat ključ, pogrešan tip i regex koji se ne prevodi.

| Polje | Podrazumevano | Značenje |
|---|---|---|
| `mainBranch` | `main` | Glavna grana: bez commita i push-a na nju, diff je prema njoj |
| `verify` | nema | Komanda za build, lint i testove; debate bez nje ne kreće |
| `docs.rules` | nema | Fajlovi sa pravilima projekta; bez njih agenti se oslanjaju na `CLAUDE.md` |
| `docs.protections` | nema | Tabela zaštita (svaki red ima test, lint, ADR ili ops checklist) |
| `docs.adr` | nema | Folder sa ADR-ovima |
| `docs.locked` | nema | Putanje koje implementer ne menja |
| `plan.sections`, `plan.paths` | `Pravila`, `Kriterijumi prihvatanja`, `Putanje`; `Putanje` | Obavezne sekcije plana i sekcija sa putanjama; naslov se poklapa po prvoj reči |
| `skills.base` | implementer: `devloop:code-quality`; critic: `devloop:security-privacy` i `devloop:code-quality`; reviewer-security: `devloop:security-privacy`; reviewer-arch: `devloop:quality-ops` i `devloop:code-quality` | Skillovi koje agent uvek dobija |
| `skills.byPath` | nema | `[{ "pattern": "<regex>", "skills": [...] }]`: implementer i critic dobijaju skillove po putanjama iz plana i diff-a |
| `debate.maxRounds`, `debate.budgetStepUsd` | `3`, `30` | Runde po fazi pre pitanja vlasniku; korak troška posle kog skript pita „Nastavi?" |
| `debate.model`, `debate.effort` | `opus`; `xhigh`, sudija `high` | Model i effort po agentu (`command` je za `/code-review` i `/security-review`) |
| `debate.dir` | `.debate` | Folder za stanje i izveštaj; ide u `.gitignore` |
| `ids.prefixes`, `ids.defined`, `ids.sources` | nema | Provera da svaki ID pravila iz `sources` postoji u `defined`; bez `prefixes` ne radi ništa |
| `git.commitTypes`, `git.branch` | 10 tipova Conventional Commits; `feat\|fix\|chore/<oblast>-<opis>` | Oblik commit poruke i imena grane |
| `git.hooksPath` | `.githooks` | Jedina dozvoljena vrednost za `core.hooksPath` |
| `pentest.hosts`, `pentest.suffixes` | localhost, 127.0.0.1, [::1]; `.localhost` | Dozvoljeni ciljevi pentesta; produkcija nikad |
| `pentest.reports`, `pentest.effort` | `docs/pentest`; `xhigh` | Jedini folder u koji pentest agent piše; effort agenta |
| `migrations.label` | `migration:contract` | Oznaka PR-a bez koje destruktivna SQL migracija ne prolazi |

Skill iz plugina se piše `devloop:<ime>`, skill projekta golim imenom iz `.claude/skills/`.

## Šta je u pluginu

- `agents/`: `devloop:implementer`, `critic`, `reviewer-security`, `reviewer-arch`, `judge`, `pentest`.
- `skills/`: `init` i `new-skill` (format skilla projekta u `new-skill/references/format.md`); `security-privacy`, `quality-ops` i `code-quality`, opšta pravila sa standardnim ID-jevima (OWASP API Top 10 2023, ASVS 5.0, GDPR i ZZPL, OWASP CI/CD Top 10, OpenSSF Scorecard, 12-Factor, WCAG 2.2), svaki sa evalima i `trigger.json`. Pravila projekta imaju prednost. `init/`: mehanika init-a i new-skill-a (kopije i upis konfiga).
- `hooks/`: git-guard (svaka sesija, radi i bez konfiga) i pentest-guard (samo `devloop:pentest`); u `hooks.json` je i provera ID-jeva posle izmene.
- `checks/`: `config.mjs` (jedini čitač konfiga) i provere `commits`, `actions-pinned`, `migrations`, `ids`; init ih kopira u `tools/checks/` projekta, da rade u CI-ju i bez plugina.
- `githooks/`: `commit-msg`, `pre-commit`, `pre-push`; init ih kopira u `.githooks/` projekta.
- `ci/`: GitHub workflow-i `devloop.yml` (ID-jevi, zakačene akcije, commitovi, ime grane) i `devloop-migrations.yml`; init ih kopira u `.github/workflows/` po izboru.
- `pentest/`: omotači za curl, ZAP i nuclei; svaki proverava cilj pre zahteva.
- `debate/`: skript debate loop-a. `bin/devloop.mjs`: komanda.

## Testovi

```bash
npm test
```

Evali skillova (`claude plugin eval`, koštaju) pokreću se nad folderom skilla; `--eval-dir` unutar `skills/` CLI odbija. Evali pišu fajlove, pa im alati iz `allowed_tools` trebaju kroz `--allow-tools`; bez toga model kod samo opiše. Svaki slučaj ide i bez skilla radi poređenja, pa je poziva dvostruko više; `--case <ime>` pokreće jedan slučaj:

```bash
claude plugin eval ~/Documents/devloop/skills/security-privacy --allow-tools Write Edit Bash
```

Optimizacija opisa (okidača) kroz skill-creator nad `evals/trigger.json` još nije puštana.
