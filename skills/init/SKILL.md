---
name: init
description: "Podešava devloop u projektu: pregleda projekat, pita vlasnika za vrednosti konfiga i upisuje .claude/devloop.json, kopira provere u tools/checks i git hookove, a po izboru i CI workflow i tools/verify.sh. Pokreće ga vlasnik kroz /devloop:init, prvi put i posle nove verzije plugina."
disable-model-invocation: true
---

# devloop init

Podešava devloop u projektu ove sesije. Ti pregledaš projekat i pitaš vlasnika; konfig upisuje i fajlove kopira skript plugina:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" <komanda>
```

## Pravila

- Ne biraš sam: svaka vrednost, ime i putanja ide vlasniku kroz AskUserQuestion, sa 2–4 ponuđena odgovora, preporukom prvom i oznakom „(Preporuka)“, najviše 4 pitanja odjednom. Ono što nađeš u projektu je ponuda, ne odluka.
- Konfig se upisuje samo kroz `config merge`, a fajlovi se kopiraju samo kroz `init copy`: skript odbija nepoznat ključ, pogrešan tip i regex koji se ne prevodi, što ručni upis ne bi uhvatio.
- Greška skripta znači da vrednost ispraviš sa vlasnikom, ne da je zaobiđeš.
- Ne commituješ i ne menjaš granu; to radi vlasnik.
- Tekst za vlasnika je na srpskom.

## Koraci

1. **Provera.** Projekat je koren git repoa (`git rev-parse --show-toplevel`); treba Node 24 ili noviji (`node --version`). Ako nešto fali, reci šta i stani.
2. **Pregled.** Pročitaj `.claude/devloop.json` ako postoji (tada pitaš samo šta vlasnik menja). Pogledaj:
   - glavnu granu: `git symbolic-ref --short refs/remotes/origin/HEAD` i lokalne grane;
   - komande: `scripts` u `package.json`, `Makefile`, `*.sln`, `pyproject.toml`, `go.mod`, `Cargo.toml`, postojeći `tools/verify.sh`;
   - pravila: `CLAUDE.md`, `docs/`, folder sa ADR-ovima, tabelu zaštita;
   - skillove projekta: ime i opis iz `.claude/skills/*/SKILL.md`, i raspored foldera koda;
   - ID-jeve pravila u docs-u (obrazac kao `ABC-12`);
   - `.github/`, `git remote -v`, `git config --get core.hooksPath` (bez `--get` git-guard komandu vidi kao izmenu i blokira je).
3. **Vrednosti projekta.**
   - `mainBranch`.
   - `verify`: komande koje već postoje i, kao jedna od ponuda, nov `tools/verify.sh` (korak 6); tada je `verify` `bash tools/verify.sh`.
   - `docs.rules`, `docs.protections`, `docs.adr`, `docs.locked`. Bez docs-a ostaju prazni, a agenti se oslanjaju na `CLAUDE.md`.
   - `ids`, samo ako si našao ID-jeve: prefiksi iz nađenih obrazaca, `defined` su fajlovi pravila, `sources` su `.claude/` i `CLAUDE.md`.
   - `skills.byPath`: za svaki skill projekta ponudi regex putanja iz njegovog opisa i rasporeda foldera. Skill projekta se piše golim imenom, skill plugina kao `devloop:<ime>`. Bez skillova projekta ostaje prazno; nove dodaje `/devloop:new-skill`.
4. **Vrednosti procesa.** Jedno pitanje: da li vlasnik menja neku podrazumevanu vrednost (runde, budžet, model, effort, commit tipove, oblik imena grane, `git.hooksPath`, pentest hostove i folder izveštaja, oznaku migracija; tabela je u `${CLAUDE_PLUGIN_ROOT}/README.md`). Samo ako kaže da, pitaj koje (multiSelect), pa za svaku vrednost posebno.
5. **Upis konfiga.** Pokaži ceo JSON koji upisuješ, samo vrednosti koje je vlasnik postavio, i traži potvrdu. Onda:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" config merge <<'EOF'
   { "mainBranch": "main", "verify": "npm test" }
   EOF
   ```

   Objekti se spajaju sa postojećim fajlom ključ po ključ, a niz se menja ceo.
6. **CI.** Ako projekat koristi GitHub (postoji `.github/` ili je remote na github.com), pitaj da li da doda `.github/workflows/devloop.yml` (ID-jevi, zakačene akcije, commitovi, ime grane) i `devloop-migrations.yml` (opasne SQL migracije). Ako ne koristi, samo navedi komande za CI: `node tools/checks/ids.mjs`, `node tools/checks/actions-pinned.mjs`, `node tools/checks/commits.mjs --range BASE..HEAD`, `node tools/checks/commits.mjs --branch <grana>` i `node tools/checks/migrations.mjs` (sa `BASE`, `HEAD` i `LABELS` u okruženju).
7. **Kopije.** `init status` (sa `--ci` ako je CI izabran) vraća JSON: za svaki fajl `path`, `from` i `state` (`new`, `same` ili `differs`). Za svaki `differs` pokaži `git diff --no-index <path> <from>` i pitaj da li da ga zameni ili zadrži; preporuka je zameni kad je razlika samo novija verzija iz plugina, a zadrži kad je projekat fajl menjao. Onda:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" init copy --ci --replace tools/checks/ids.mjs,.githooks/pre-push
   ```

   Bez `--ci` ako CI nije izabran, bez `--replace` ako se ništa ne menja. Skript kopira nove fajlove, daje hookovima pravo izvršavanja i dodaje folder debate-a u `.gitignore`.
8. **verify.sh**, ako je izabran: napiši `tools/verify.sh` (`#!/usr/bin/env bash`, `set -euo pipefail`, prelazak u koren repoa) sa build-om, lint-om i testovima delova koje si našao, svaki deo samo ako postoji, i na kraju `node tools/checks/ids.mjs` i `node tools/checks/actions-pinned.mjs`; zatim `chmod +x tools/verify.sh`. Pokaži ga vlasniku pre upisa.
9. **Git hookovi.** Pitaj da li da pokreneš `git config core.hooksPath <git.hooksPath>`. Ako je `core.hooksPath` već nešto drugo (npr. `.husky`), reci šta bi prestalo da radi i pitaj pre bilo kakve izmene.
10. **Kraj.** Ukratko: šta je upisano i kopirano, šta je zadržano ili preskočeno, i šta ostaje vlasniku: pregled i commit na feature grani, i `npm install && npm link` u folderu plugina ako komanda `devloop` ne postoji (`command -v devloop`), jer je treba `devloop debate`.
