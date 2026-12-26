---
name: new-skill
description: "Pravi nov skill projekta u formatu devloop-a (pravila, checklist pre merge-a, tipične greške, primer dobro i loše, evals i trigger.json) kroz skill-creator i dodaje ga u mapu skillova debate loop-a u .claude/devloop.json. Koristi ga kad vlasnik traži nov skill za projekat, kad pravila jedne oblasti koda (backend, frontend, baza, testovi, deploy) treba da znaju agenti i sesije, ili kad znanje projekta iz docs-a i koda treba pretočiti u skill, čak i kad ne kaže reč skill."
---

# devloop new-skill

Pravi skill projekta u `.claude/skills/<ime>/` i upisuje ga u mapu skillova, pa ga debate loop daje implementer-u, critic-u i recenzentima. Format je u [references/format.md](references/format.md); pročitaj ga pre nacrta.

## Pravila

- Ne biraš sam: svaka nejasnoća i svaki izbor između dve ili više mogućnosti, i ime, raspored fajlova ili pravilo, ide vlasniku kroz AskUserQuestion, sa 2–4 ponuđena odgovora, preporukom prvom i oznakom „(Preporuka)“.
- Skill-creator je obavezan; bez njega ne praviš skill.
- HTML viewer skill-creator-a se ne koristi: nacrt, testove i rezultate pokazuješ u chatu, a svaka nejasnoća se rešava pre konačnog skilla.
- Konfig se menja samo kroz `config merge`, jer skript proverava ključeve, tipove i regex.
- Evali i optimizacija opisa koštaju, pa ih pokrećeš tek kad vlasnik odobri, uz broj poziva koji idu.
- Ne commituješ i ne menjaš granu; to radi vlasnik.
- Tekst skilla, evala i upita je na srpskom; kod, nazivi i primeri koda na engleskom.

## Koraci

1. **skill-creator.** Proveri da je skill `skill-creator` u listi dostupnih skillova, pod bilo kojim pluginom (npr. `skill-creator:skill-creator` ili `anthropic-skills:skill-creator`). Ako nije, stani i reci vlasniku da pokrene `claude plugin install skill-creator@claude-plugins-official`, pa novu sesiju.
2. **Konfig.** Pročitaj vrednosti koje skill koristi:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/checks/config.mjs" docs
   node "${CLAUDE_PLUGIN_ROOT}/checks/config.mjs" ids
   node "${CLAUDE_PLUGIN_ROOT}/checks/config.mjs" skills
   ```

3. **Oblast.** Pitaj šta skill pokriva, odakle dolaze pravila (fajlovi iz `docs.rules`, kod, opis vlasnika) i gde je granica prema postojećim skillovima u `.claude/skills/`. Ime je `<folder projekta>-<oblast>`, malim slovima sa crticama; ponudi ga i potvrdi.
4. **Nacrt.** Učitaj skill-creator i prati njegov tok za nov skill, sa formatom iz `references/format.md` umesto njegovog podrazumevanog. Pravilo je rečenica + ID kad `ids.prefixes` nije prazan i pravilo ima ID u `ids.defined`; pravilo bez ID-ja, i svako pravilo u projektu bez ID-jeva, je rečenica + kratak razlog. Fajlove skilla piši alatima Write i Edit, ne kroz Bash, da vlasnik vidi izmene i da provera ID-jeva posle izmene radi. Nacrt pokaži vlasniku po delovima i ispravi pre sledećeg koraka.
5. **Testovi.** Napiši 2–3 evala u formatu `claude plugin eval` i `evals/trigger.json` sa oko 20 upita (format u `references/format.md`). Vlasnik ih pregleda pre upisa. Pokretanje (`claude plugin eval .claude/skills/<ime> --allow-tools Write Edit Bash`, jer bez dozvole model ne može da piše fajlove, i optimizacija opisa kroz skill-creator) ide tek uz njegovo odobrenje.
6. **Mapa skillova.** Predloži red za `skills.byPath`: regex putanja koje skill pokriva, da ga implementer i critic dobiju po putanjama iz plana i diff-a. Pitaj i da li ga neki agent dobija uvek (`skills.base`: implementer, critic, reviewer-security, reviewer-arch, judge). Posle potvrde pošalji cele nove nizove (postojeći redovi i nov), jer se niz menja ceo:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" config merge <<'EOF'
   { "skills": { "byPath": [{ "pattern": "^backend/", "skills": ["shop-backend"] }] } }
   EOF
   ```

7. **Provera ID-jeva.** `node "${CLAUDE_PLUGIN_ROOT}/checks/ids.mjs"` (bez `ids.prefixes` ne radi ništa); ID koji ne postoji u docs-u ispravi sa vlasnikom.
8. **Kraj.** Ukratko: šta je napravljeno, šta je pokrenuto, a šta nije, i šta ostaje vlasniku (pregled i commit na feature grani).
