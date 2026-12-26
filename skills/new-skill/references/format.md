# Format skilla projekta

Skill je kratak: pravila, checklist, tipične greške i primer. Pravilo koje se može proveriti automatski (lint, test, CI) ide tamo, a skill ga samo pominje. Duži delovi (tabele, duži anti-primeri) idu u `references/`; `SKILL.md` ostaje ispod oko 500 redova.

## Fajlovi

```
.claude/skills/<ime>/
  SKILL.md
  references/            duži delovi, po potrebi
  evals/
    trigger.json
    <slucaj>/
      case.yaml
      prompt.md
      graders/
        01-<sta-proverava>.md
```

## SKILL.md

Opis je okidač: šta skill sadrži (nabrojane teme) i kada se koristi, malo nametljivo, jer se skillovi češće ne okinu nego što se okinu. Stoji pod dvostrukim navodnicima, bez `"` i `\` unutra, najviše 1024 znaka: YAML bez navodnika seče opis na ` #` ili `: `, a duži opis skill-creator odbija.

````markdown
---
name: <projekat>-<oblast>
description: "Pravila, checklist i tipične greške za <oblast> u <projekat> - <teme, nabrojane>. Koristi ga uvek kad pišeš, menjaš ili pregledaš <šta>, čak i kad zadatak deluje mali (<primeri>), i kad critic ili recenzent proverava takav feature."
---

# <projekat>-<oblast>

<Jedan pasus: od čega skill čuva projekat.>

<Samo kad konfig ima docs.rules:> **Izvor istine su <fajlovi iz docs.rules>, ne ovaj skill.** Svako pravilo ovde je jedna rečenica; uz ID su razlog i detalji u docs-u. Ako se skill i docs razilaze, važi docs, a razilaženje prijavi kao nalaz.

Van ovog skilla: <šta pokrivaju drugi skillovi, po imenu>.

## Kada se koristi

- <vrsta izmene ili fajla>
- Review (<koji recenzent>).

## Pravila

- Ne biraš sam: svaka nejasnoća i svaki izbor između dve ili više mogućnosti, i ime, raspored fajlova ili pomoćna funkcija, ide vlasniku kao pitanje sa ponuđenim odgovorima (interaktivno AskUserQuestion, u debate loop-u `questions`), osim onog što plan, pravilo, postojeći kod ili odluka vlasnika jednoznačno određuju.

### <podoblast>

- <MUST ili NEVER, jedna rečenica> (<ID>).
- <MUST ili NEVER, jedna rečenica>: <kratak razlog>.

## Checklist pre merge-a

- [ ] <proverljiva stavka>

## Tipične greške

- <greška iz istorije projekta: bug, incident, nalaz review-a> (<referenca, ako postoji>).

## Primer: dobro i loše

<Loše, pa dobro, kratkim kodom ili pseudokodom, sa jednim redom zašto.>
````

Oblik pravila: sa ID-jem kad konfig ima `ids.prefixes` i pravilo ima ID u `ids.defined` (hook to proverava posle upisa); sa kratkim razlogom kad projekat nema ID-jeve ili pravilo nema ID u docs-u.

## Evali (`claude plugin eval`)

2–3 slučaja; svaki je zadatak kakav bi vlasnik napisao, bez imena skilla, a graderi proveravaju da izlaz poštuje pravila i checklist.

`case.yaml`:

```yaml
schema_version: "1.1"
name: <slucaj>
expected_outcome: |
  <Šta dobar izlaz radi, u 2-4 reda, sa ID-jevima ili razlozima pravila.>
```

`prompt.md`:

```markdown
---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

<Zadatak, kako bi ga vlasnik napisao.>
```

`graders/01-<sta-proverava>.md`, jedna proverljiva tvrdnja po fajlu:

```markdown
---
type: llm
focus: trace
weight: 1
---

<Jedna tvrdnja o izlazu, sa ID-jem ili razlogom pravila.>
```

## trigger.json

Oko 20 upita, uglavnom na srpskom, kako bi ih vlasnik zaista napisao: pola treba da okine skill (različite formulacije, i bez imena oblasti), pola su bliski promašaji (isti pojmovi, a treba nešto drugo). Vlasnik ih pregleda pre upisa.

```json
[
  { "query": "<upit>", "should_trigger": true },
  { "query": "<bliski promašaj>", "should_trigger": false }
]
```
