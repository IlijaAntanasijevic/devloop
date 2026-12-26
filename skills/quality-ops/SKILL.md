---
name: quality-ops
description: "Opšta pravila, checklist i tipične greške za testove, CI, git, zavisnosti, release, deploy i operativu bilo kog projekta, sa ID-jevima iz OWASP CI/CD Top 10, OpenSSF Scorecard-a, 12-Factor-a, ASVS 5.0, Conventional Commits i SemVer - test ishoda, prava baza u integracionim testovima, testovi bez deljenog stanja, lažni sat, bez retry-a i praga pokrivenosti, CI na svaki PR, zakačene akcije i slike, prava tokena u workflow-u, grane, Conventional Commits, PR, migracije expand/contract, lock fajl i ažuriranje zavisnosti, build jednom i deploy po digest-u na tag, health-gate i rollback, konfiguracija i tajne, kontejneri, strukturisani logovi, trace ID, health live i ready, alarmi, backup i restore drill. Koristi ga uvek kad pišeš, menjaš ili pregledaš test, fixture, CI workflow, Dockerfile, compose, deploy, konfiguraciju, log, health, alarm, backup, commit, PR, migraciju ili release, čak i kad zadatak deluje mali (nov test, nov korak u workflow-u, nova tajna), i kad reviewer-arch proverava feature."
---

# quality-ops

Čuva projekat od testova koji prolaze nad lažnom bazom, od flaky testova sakrivenih ponavljanjem, od CI-ja koji se može zaobići ili zatrovati, od dev konfiguracije u produkciji, od deploy-a koji se ne može vratiti, od tajni u repou i od greške koju niko ne vidi.

**Pravila projekta imaju prednost.** Ako se pravilo projekta i ovaj skill razilaze, važi projekat. Kad nije jasno da li projekat namerno odstupa, to je pitanje za vlasnika, ne nalaz. Svako pravilo ovde je jedna rečenica sa razlogom i, gde postoji, standardnim ID-jem: OWASP Top 10 CI/CD rizika (`CICD-SEC-1`), OpenSSF Scorecard (`Scorecard Pinned-Dependencies`), 12-Factor (`12-Factor III`), ASVS 5.0 (`ASVS V13.3.1`), Conventional Commits 1.0.0 i SemVer 2.0.0. Nalaz sme da navede taj ID; ID koji ovde ne postoji ne izmišlja. Pravilo bez standarda nosi samo razlog.

Van ovog skilla: kako se piše kod, slojevi, podaci i frontend su u `devloop:code-quality`; šta se testira za bezbednost i privatnost je u `devloop:security-privacy`; tehnologija projekta je u skillovima projekta.

## Kada se koristi

- Nov ili izmenjen test, fixture, builder ili test vektor.
- CI workflow, lint, statička analiza, provera commitova, ažuriranje zavisnosti.
- Grana, commit poruka, PR, migracija baze, tag i release.
- Dockerfile, compose, deploy, staging, konfiguracija, tajne.
- Logovi, metrike, tragovi, health, alarmi, backup i restore.
- Review (reviewer-arch).

## Pravila

- Ne biraš sam: svaka nejasnoća i svaki izbor između dve ili više mogućnosti, i ime, raspored fajlova ili pomoćna funkcija, ide vlasniku kao pitanje sa ponuđenim odgovorima (interaktivno AskUserQuestion, u debate loop-u `questions`), osim onog što plan, pravilo projekta, postojeći kod ili odluka vlasnika jednoznačno određuju.

### Testovi

- Nijedan feature bez testa, a test proverava ishod (odgovor, stanje u bazi, poslatu poruku), ne implementaciju: test implementacije puca pri svakom refaktoru, a bug ne hvata.
- Integracioni test ide nad istom vrstom baze kao produkcija (npr. u kontejneru), nikad nad bazom u memoriji ni lažnim repozitorijumom: filteri, ograničenja, transakcije i SQL se tamo ponašaju drugačije (12-Factor X).
- Testovi ne dele stanje: svaka test klasa ima svoju bazu ili transakciju, pa redosled i paralelno pokretanje ne menjaju ishod.
- Vreme u testu dolazi iz lažnog sata koji test pomera, nikad iz pravog sata ni `sleep`-a: test sa pravim satom pada u ponoć, na kraju meseca i pri promeni vremena.
- Test podaci se prave kroz buildere ili fabrike u testovima: izmena modela se tada menja na jednom mestu.
- Bezbednosni testovi (tuđ objekat za svaku rutu sa ID-jem, test po ćeliji matrice prava, fixture sa dve organizacije) su pravilo iz `devloop:security-privacy`; ovde se samo pišu po ovim pravilima.
- Pravilo koje postoji na dva mesta (server i klijent, dva jezika) ima zajedničke test vektore koje prolaze obe strane: inače se dve implementacije tiho raziđu.
- E2E testovi pokrivaju kriterijume prihvatanja i glavne tokove, a grane i detalji idu u brže testove.
- Nijedan test se ne ponavlja automatski; flaky test se odmah popravlja kao bug: ponavljanje sakriva trku koja se dešava i u produkciji.
- Pokrivenost se samo prikazuje, bez praga: prag tera na testove koji ništa ne proveravaju.
- Test se ne preskače ni ne gasi da bi CI prošao; ako pravilo više ne važi, menja se pravilo, pa test.

### CI

- Svaki PR pre merge-a pokreće build, lint, statičku analizu, testove i proveru tajni (Scorecard CI-Tests, Scorecard SAST).
- Upozorenja kompajlera i lintera su greške u CI-ju: ignorisano upozorenje postaje bug.
- Provera koja smeta menja se kroz pravilo projekta, nikad gašenjem u workflow-u.
- Akcije i slike u CI-ju su zakačene po punom SHA ili digest-u, uz komentar sa verzijom: tag može da se pomeri na drugi kod (Scorecard Pinned-Dependencies, CICD-SEC-3).
- Token workflow-a ima samo prava koja koristi, podrazumevano samo čitanje (Scorecard Token-Permissions, CICD-SEC-5).
- Workflow ne pokreće kod iz forka sa tajnama i ne ubacuje tekst iz PR-a (naslov, ime grane) direktno u skriptu (Scorecard Dangerous-Workflow, CICD-SEC-4).
- Tajne CI-ja su u secret store-u CI sistema, kratkog veka gde može (npr. OIDC), nikad u repou ni u logu run-a (CICD-SEC-6).
- Stariji run iste grane se otkazuje, a zavisnosti idu kroz keš: spor CI se zaobilazi.

### Git, PR i migracije

- Svaka izmena ide sa feature grane kroz PR; na glavnu granu se ne commituje i ne push-uje, a spaja vlasnik posle zelenog CI-ja i review-a (CICD-SEC-1, Scorecard Branch-Protection, Scorecard Code-Review).
- Ime grane prati oblik iz konfiga, a svaki commit grane je Conventional Commit, što CI proverava commit po commit (Conventional Commits 1.0.0).
- PR navodi šta se menja, koja pravila dira, kako je testirano i kako se vraća; izveštaj debate loop-a ide u PR.
- Migracija baze ide expand/contract: svaki korak radi i sa prethodnom verzijom aplikacije, a destruktivan korak (DROP, rename) ide zasebno, uz oznaku koju dodaje vlasnik: inače rollback aplikacije zatiče bazu koju ne razume.
- Migracija ima SQL skript koji se čita u PR-u.
- Generisani binarni fajlovi nisu u repou (Scorecard Binary-Artifacts).

### Zavisnosti i lanac snabdevanja

- Zavisnosti su deklarisane, sa lock fajlom u repou, a build ne povlači ništa nedeklarisano (12-Factor II, Scorecard Pinned-Dependencies).
- Alat za ažuriranje (Dependabot, Renovate) radi redovno, a bezbednosna ažuriranja idu odmah (Scorecard Dependency-Update-Tool, Scorecard Vulnerabilities).
- Nova zavisnost je pitanje za vlasnika (potreba, održavanje, licenca), a nekoliko redova koda se ne menja paketom (CICD-SEC-3).
- Tuđe slike (baza, proxy) zakačene su po digest-u (CICD-SEC-3, CICD-SEC-9).

### Release i deploy

- Build, release i run su odvojeni: slika se gradi jednom u CI-ju, a ista slika ide u staging i produkciju po digest-u, nikad build na serveru (12-Factor V, CICD-SEC-9).
- Produkcija se deploy-uje na tag `vX.Y.Z` koji pravi vlasnik, a ne na merge (SemVer 2.0.0, CICD-SEC-1).
- Beleške izdanja se generišu iz Conventional Commits poruka (Conventional Commits 1.0.0).
- Deploy pre prebacivanja saobraćaja čeka health koji dira bazu i obavezne zavisnosti, a rollback je prethodni digest: deploy koji se ne može vratiti za minut nije spreman.
- Aplikacija brzo startuje i uredno se gasi (završi zahteve u toku, otpusti poslove) (12-Factor IX).
- Staging je što sličniji produkciji, bez pravih ličnih podataka (12-Factor X).
- CI pristupa serveru samo kroz uzak, autentifikovan kanal, sa ključem namenjenim samo deploy-u (CICD-SEC-2).

### Konfiguracija i tajne

- Konfiguracija se razlikuje po okruženju samo kroz okruženje (env, secrets), ne kroz kod ni kroz fajl koji se sam učita (12-Factor III).
- Aplikacija ne startuje bez obavezne tajne ili podešavanja: bez toga funkcija tiho ne radi u produkciji.
- Tajne su u secret store-u, nikad u repou, slici, env fajlu u repou ni logu (ASVS V13.3.1, CICD-SEC-6).
- Produkcija nema dev podešavanja: debug je isključen, port baze nije javan, a override fajl se ne učitava sam (ASVS V13.4.2).
- Kontejneri rade kao ne-root korisnik, sa limitima memorije i CPU-a, a `.dockerignore` drži tajne i `.git` van slike (ASVS V13.2.2, V13.4.1).
- Aplikacija ne drži stanje u procesu; stanje je u bazi ili spoljnom servisu (12-Factor IV, 12-Factor VI).

### Observability

- Logovi su strukturisani (npr. JSON) i idu na stdout, a čuva ih i rotira platforma (12-Factor XI).
- Log nema telo zahteva, tajne ni lične podatke, a email je maskiran (ASVS V16.2.5).
- Svaki log i greška nose trace ID (W3C Trace Context), a odgovor na grešku ga vraća, da se prijava korisnika poveže sa logom (ASVS V16.2.1).
- Vreme u logu je UTC, sa sinhronizovanim satom (ASVS V16.2.2).
- Neočekivana greška i pad bezbednosne kontrole se loguju (ASVS V16.3.4).
- Greške idu u error tracking bez ličnih podataka, vezane za verziju izdanja.
- Health ima `live` (proces radi) i `ready` (baza i obavezne zavisnosti); `ready` nije javan i ne pokazuje tajne (ASVS V13.4.5).
- Alarmi postoje za pad health-a, stopu grešaka 5xx, latenciju, popunjenost diska i baze, neuspeo backup i zaglavljen posao: greška koju niko ne vidi traje danima.
- Pozadinski posao beleži vreme poslednjeg uspeha, pa alarm vidi zastoj.

### Backup i restore

- Backup postoji pre prvog korisnika: automatski, šifrovan, van servera, sa proverom integriteta.
- Ključ za šifrovanje backup-a čuva se odvojeno od backup-a.
- Restore se redovno proba na novom serveru (baza i ključevi), uz ponovnu primenu brisanja po zahtevima lica: backup koji nikad nije vraćen nije backup.

## Checklist pre merge-a

- [ ] Nijedan izbor ni tumačenje koje plan i pravila projekta ne određuju nije napravljen bez odgovora vlasnika.
- [ ] Svaki feature ima test ishoda; integracioni test ide nad pravom bazom, bez deljenog stanja, sa lažnim satom.
- [ ] Nijedan retry, skip ni ugašena provera bez promene pravila projekta.
- [ ] Grana i svi commitovi prate oblik iz konfiga; PR je popunjen, sa izveštajem debate loop-a.
- [ ] Migracija ima SQL skript i ide expand/contract; destruktivan korak ima oznaku vlasnika.
- [ ] Nova akcija ili slika je zakačena po SHA ili digest-u; token workflow-a ima najmanja prava.
- [ ] Nova zavisnost je odobrena i ulazi kroz lock fajl.
- [ ] Nova tajna je u secret store-u, a aplikacija bez nje ne startuje.
- [ ] Nov log ili metrika nema lične podatke ni tajne; greška nosi trace ID.
- [ ] Nova spoljna zavisnost ima stanje u `ready` health-u i alarm.
- [ ] Dockerfile i compose: ne-root, limiti, bez javnog porta baze i dev podešavanja.

## Tipične greške

| Klasa | Kako izgleda | Zaštita | ID |
|---|---|---|---|
| Lažna baza u testovima | Baza u memoriji bez filtera, ograničenja i transakcija; test prolazi, produkcija pada | Prava baza u kontejneru, baza po test klasi | 12-Factor X |
| Flaky test sakriven ponavljanjem | `retry: 3` u CI-ju; trka koja obara test obara i produkciju | Bez retry-a, popravka kao bug | — |
| Pravi sat u testu | Test retencije prolazi danas, a pada prvog u mesecu | Lažni sat | — |
| Pomerljiv tag akcije | `uses: some/action@v3` dobije zlonameran kod pod istim tagom | Pun SHA uz komentar verzije | Scorecard Pinned-Dependencies, CICD-SEC-3 |
| Injekcija u workflow | `run: echo "${{ github.event.pull_request.title }}"` izvrši naslov PR-a | Tekst kroz env promenljivu, bez tajni za forkove | Scorecard Dangerous-Workflow, CICD-SEC-4 |
| Dev konfiguracija u produkciji | Override fajl se učita sam: port baze javan, debug uključen | Konfiguracija samo kroz okruženje | 12-Factor III, ASVS V13.4.2 |
| Build na serveru | `git pull` i build na produkcionom serveru, bez mogućnosti vraćanja | Slika iz CI-ja po digest-u, rollback na prethodni | 12-Factor V, CICD-SEC-9 |
| Tiho ugašena funkcija | Bez ključa za mail aplikacija radi, a mail nikad ne ode | Start pada bez obavezne tajne; status u `ready` | — |
| Nema backup-a | Prvi kvar diska briše sve | Backup pre prvog korisnika, proba vraćanja | — |
| Destruktivna migracija | DROP kolone u istom izdanju koje je prestalo da je koristi; rollback puca | Expand/contract, oznaka vlasnika | — |

## Primer: dobro i loše

Integracioni test. Loše: baza u memoriji, pravi sat, deljeno stanje i jedna organizacija.

```text
db = InMemoryDatabase()                         // no filters, constraints, transactions or SQL
fixture shared by all test classes              // one test's rows break another's
test "retention deletes rows older than 30 days":
  insert(row, createdAt = now() - 31 days)      // real clock
  runRetention()
  assert count() == 0                           // passes even if the real query is wrong
```

Dobro: prava baza po test klasi, lažni sat, red tačno na granici i dve organizacije.

```text
container = DatabaseContainer(sameEngineAsProduction)   // started once per run
class RetentionTests:
  db    = container.restoreTemplateAs(uniqueName())     // own database per class, migrations applied once
  clock = FakeClock("2027-01-15T12:00:00Z")
  world = Builders(db).twoOrganizations()

  test "deletes only rows strictly older than the limit":
    old   = world.orgA.row(createdAt = clock.now - 30 days - 1 second)
    edge  = world.orgA.row(createdAt = clock.now - 30 days)
    other = world.orgB.row(createdAt = clock.now - 31 days)
    runRetention(scope = world.orgA, clock)
    assert db.exists(edge) and not db.exists(old)
    assert db.exists(other)                             // a job for one organization never touches another
```

Zašto je drugo bolje: SQL, ograničenja i transakcije rade kao u produkciji, ishod ne zavisi od dana ni od drugih testova, a red na granici i druga organizacija hvataju greške koje prvi test propušta. Nazivi su ilustrativni.
