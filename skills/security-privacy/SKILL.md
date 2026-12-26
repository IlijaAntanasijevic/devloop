---
name: security-privacy
description: "Opšta pravila, checklist i tipične greške za bezbednost i privatnost bilo kog projekta, sa ID-jevima iz OWASP API Top 10 2023, ASVS 5.0, GDPR-a i ZZPL-a - granice podataka (tenant, organizacija, nalog), BOLA, BFLA i BOPLA, matrica prava, mass assignment, poslovna ograničenja na serveru, prijava, sesije i opoziv, lozinke, MFA, kriptografija, tokeni u linkovima, tajne, kolačići, CSRF, CORS, security headeri, validacija, injekcije, enkodovanje, upload, uvoz i izvoz, limiti i rate limit, SSRF, spoljni servisi, greške, audit log, lični i osetljivi podaci, minimizacija, rok čuvanja, brisanje, treće strane. Koristi ga uvek kad pišeš, menjaš ili pregledaš rutu, handler ili metodu koja prima ID, prijavu, sesiju, link, token, upload, izvoz, poziv spoljnog URL-a ili lično polje, čak i kad zadatak deluje mali (nova ruta, novo polje, nova uloga), i kad critic, reviewer-security ili pentest proverava feature."
---

# security-privacy

Čuva projekat od curenja podataka između korisnika i organizacija, od zaobilaženja prava preko API-ja, od preuzimanja naloga i od ličnih podataka tamo gde ne smeju da budu. Zahtev prolazi ovim redom: identitet iz sesije → pravo funkcije (BFLA) → upit koji već nosi opseg (BOLA, granica) → samo dozvoljena polja na ulazu i izlazu (BOPLA) → poslovna ograničenja na serveru → odgovor bez internih detalja.

**Pravila projekta imaju prednost.** Ako se pravilo projekta i ovaj skill razilaze, važi projekat. Kad nije jasno da li projekat namerno odstupa, to je pitanje za vlasnika, ne nalaz. Svako pravilo ovde je jedna rečenica sa razlogom i standardnim ID-jem: OWASP API Security Top 10 2023 (`API1:2023`), OWASP ASVS 5.0 (`ASVS V8.2.2`), GDPR i ZZPL (član). Nalaz sme da navede taj ID; ID koji ovde ne postoji ne izmišlja.

Van ovog skilla: testovi, CI, git, zavisnosti, logovi kao operativa i deploy su u `devloop:quality-ops`; tehnologija i domen projekta su u skillovima projekta.

## Kada se koristi

- Nova ili izmenjena ruta, handler, metoda ili realtime kanal koji prima ID ili menja podatke.
- Nova uloga, pravo ili poslovno ograničenje (status, rok, kvota, zaključavanje).
- Prijava, registracija, sesija, lozinka, MFA, link sa tokenom, ključ, tajna.
- Upload, uvoz, izvoz, mail sa korisničkim sadržajem, poziv URL-a koji je dao korisnik, spoljni servis.
- Novo lično ili osetljivo polje, nov log, nova treća strana u browseru ili na serveru.
- Review i pentest (critic, reviewer-security, pentest).

## Pravila

- Ne biraš sam: svaka nejasnoća i svaki izbor između dve ili više mogućnosti, i ime, raspored fajlova ili pomoćna funkcija, ide vlasniku kao pitanje sa ponuđenim odgovorima (interaktivno AskUserQuestion, u debate loop-u `questions`), osim onog što plan, pravilo projekta, postojeći kod ili odluka vlasnika jednoznačno određuju.

### Granice podataka

- Granica (tenant, organizacija, nalog) dolazi iz sesije ili serverskog stanja, nikad iz URL-a, hosta, tela, headera ni podatka koji je prošao kroz klijenta: klijent šalje šta hoće (API1:2023, ASVS V8.4.1).
- Filter granice je fail-closed: bez granice u kontekstu upit ne vraća ništa, a upis u tuđu granicu odbija sloj podataka, ne svaki handler posebno, jer se provera u handleru zaboravi (ASVS V8.4.1).
- Zaobilaženje filtera granice postoji samo u jednom uskom modulu (administracija platforme), dostupnom samo iz te vrste sesije: zaobilaženje razliveno po kodu niko ne može da pregleda (ASVS V8.4.1).
- Pozadinski posao, keš, pretraga, izvoz i realtime kanal nose granicu u ključu ili upitu i proveravaju isto pravo kao API: sporedni kanal je najčešći put curenja (API1:2023, ASVS V8.4.1).
- Tuđ i nepostojeći objekat daju isti odgovor (404, nikad tuđi red u listi), a 403 je za funkciju koju korisnik nema: različit odgovor odaje da objekat postoji (API1:2023, ASVS V8.2.2).

### Autorizacija: BOLA, BFLA, BOPLA

- Objekat po ID-ju čita se upitom koji već nosi opseg korisnika, nikad „pročitaj pa proveri“: provera posle čitanja izostane na jednom od mnogo mesta (API1:2023, ASVS V8.2.2).
- Svaka ruta i metoda ima eksplicitno pravo iz jednog izvora (matrica prava), ruta bez prava se odbija, a anonimne rute su na listi u kodu: ruta bez pravila je ruta za svakoga (API5:2023, ASVS V8.2.1).
- Pravo se ne proverava `if`-om po ulozi rasutim po handlerima: matrica na jednom mestu može da se testira ćeliju po ćeliju (API5:2023, ASVS V8.1.1).
- Pravo i svako poslovno ograničenje (status, rok, zaključavanje, kvota) proverava server, a UI ih samo prikazuje: klijent se zaobilazi jednim zahtevom (ASVS V8.3.1, V2.2.2, V2.3.2).
- Telo se vezuje samo za polja koja ta uloga u toj akciji sme da menja, nikad za ceo entitet: inače klijent menja vlasnika, ulogu ili cenu (API3:2023, ASVS V8.2.3).
- Odgovor i realtime poruka nose samo polja koja uloga sme da vidi, kroz projekciju na serveru: polje sakriveno u UI-ju i dalje putuje mrežom (API3:2023, ASVS V8.2.3).
- Koraci toka idu redom koji proverava server, bez preskakanja (npr. isporuka pre plaćanja) (ASVS V2.3.1).
- Ograničen resurs (mesto, zaliha, kupon) zauzima se atomski, bez trke između provere i upisa: dva istovremena zahteva inače uzmu isto (ASVS V2.3.4).
- Osetljiv poslovni tok (registracija, pozivnica, kupovina, slanje poruka) ima ograničenje automatizacije po korisniku i ukupno (API6:2023, ASVS V2.4.1).
- Promena prava ili uloge važi od sledećeg zahteva: pravo zapamćeno u tokenu ili kešu važi i posle oduzimanja (ASVS V8.3.2).
- Svaka ruta sa ID-jem ima test sa objektom iz tuđe granice, a svaka ćelija matrice test prava, jer se bez testa ovo pokvari pri prvoj izmeni (API1:2023, API5:2023).

### Prijava i sesije

- Sesiju proverava server, a odjava, istek i gašenje naloga je poništavaju od sledećeg zahteva: token bez opoziva važi do isteka i kad je ukraden (ASVS V7.2.1, V7.4.1, V7.4.2).
- Token sesije je nasumičan, sa najmanje 128 bita iz CSPRNG-a, i nikad nije statički API ključ (ASVS V7.2.2, V7.2.3).
- Prijava i ponovna prijava prave novu sesiju i gase staru; inače napadač podmeće svoju sesiju (ASVS V7.2.4).
- Posle promene ili reseta lozinke ili MFA korisnik dobija ponudu da ugasi ostale sesije naloga (ASVS V7.4.3).
- Promena email-a, telefona ili MFA traži ponovnu prijavu: ukradena sesija inače preuzima nalog (ASVS V7.5.1).
- Prijava, registracija i zaboravljena lozinka ne odaju postojanje naloga ni porukom ni vremenom odgovora (API2:2023, ASVS V6.3.8).
- Prijava ima zaštitu od pogađanja i credential stuffing-a (ograničenje po nalogu i adresi, odlaganje), koja napadaču ne dozvoljava da zaključa tuđ nalog po volji (API2:2023, ASVS V6.1.1, V6.3.1).
- Ne postoje podrazumevani nalozi (admin, root) ni nedokumentovani putevi prijave (ASVS V6.3.2, V6.3.4).

### Lozinke, MFA i kriptografija

- Lozinka ima najmanje 8 znakova, ili koliko traže pravila projekta, bez pravila o vrstama znakova, i proverava se protiv liste procurelih lozinki pri registraciji i promeni (ASVS V6.2.1, V6.2.5, V6.2.12).
- Lozinka se čuva samo sporim algoritmom za lozinke sa solju (Argon2id, scrypt, bcrypt ili PBKDF2), nikad brzim hash-om ni šifrovanjem: procurela baza se inače čita za nekoliko sati (ASVS V11.4.2).
- Promena lozinke traži staru lozinku, a reset ne zaobilazi uključen MFA (ASVS V6.2.3, V6.4.3).
- MFA tajna je šifrovana, kodovi su jednokratni i kratko traju, a rezervni kodovi se čuvaju kao hash (ASVS V6.5.1, V6.5.2, V6.5.5).
- Vrednost koja ne sme da se pogodi (token, ključ, kod) dolazi iz CSPRNG-a sa najmanje 128 bita; UUID i obični `random` to nisu (ASVS V11.5.1).
- Šifruje se samo proverenom bibliotekom i autentifikovanim šifrovanjem (npr. AES-GCM), nikad ECB-om ni svojim algoritmom, a bezbednosni hash nije MD5 (ASVS V11.2.1, V11.3.1, V11.3.2, V11.3.3, V11.4.1).

### Tokeni, linkovi i tajne

- Token u linku (reset, pozivnica, magic link, potvrda email-a) je nasumičan, jednokratan, kratkog roka i vezan za svoju namenu, a u bazi je samo njegov hash: procurela baza tada ne daje upotrebljive linkove (ASVS V6.4.1, V6.5.1, V6.6.2).
- Token, ključ i lični podatak nikad nisu u URL-u ni query-ju (log, Referer, istorija); link nosi token u fragmentu ili ga odmah menja za sesiju POST-om (ASVS V14.2.1).
- Kredencijal sesije nije u localStorage-u ni u telu odgovora koji JS čita, a browser storage ne drži osetljive podatke (ASVS V3.3.4, V14.3.3).
- Tajne (ključevi, lozinke baze, API ključevi) su u vault-u ili okruženju, nikad u repou, slici ni logu, uz najmanje pravo pristupa, a aplikacija bez njih ne startuje (ASVS V13.3.1, V13.3.2).
- Servisni nalozi (baza, red, skladište) imaju samo prava koja koriste (bez DDL-a i admin prava) i nisu podrazumevani (ASVS V13.2.2, V13.2.3).

### Browser: kolačići, CSRF, CORS, headeri

- Kolačić sesije je HttpOnly, Secure, sa SameSite po nameni i prefiksom `__Host-` (bez `Domain`) (ASVS V3.3.1, V3.3.2, V3.3.3, V3.3.4).
- Mutacija ide samo kroz POST, PUT, PATCH ili DELETE i traži zaštitu od CSRF-a (token u headeru ili nestandardni header uz proveru `Origin`-a), a GET nikad ne menja stanje (ASVS V3.5.1, V3.5.3).
- CORS dozvoljava samo origin-e sa liste, nikad vraćen `Origin` iz zahteva uz kredencijale (ASVS V3.4.2).
- WebSocket i realtime kanal proveravaju `Origin` i istu sesiju kao API (ASVS V4.4.2, V4.4.3).
- Odgovori imaju HSTS, CSP (bar `object-src 'none'`, `base-uri 'none'` i `frame-ancestors`), `X-Content-Type-Options: nosniff` i `Referrer-Policy`, a odgovori sa ličnim podacima i `Cache-Control: no-store` (ASVS V3.4.1, V3.4.3, V3.4.4, V3.4.5, V3.4.6, V14.3.2).
- Preusmerenje na drugi domen ide samo na odredište sa liste (ASVS V3.7.2).
- Odjava i kraj sesije brišu lične podatke iz browser keša i storage-a (ASVS V14.3.1).

### Ulaz i izlaz

- Validacija je na serveru i po pozitivnoj listi (šta je dozvoljeno), a validacija u klijentu je samo udobnost (ASVS V2.2.1, V2.2.2).
- SQL, NoSQL i ORM upiti su parametrizovani, a ime kolone ili smer sortiranja dolazi samo sa liste: tekst iz ulaza u upitu je injekcija (ASVS V1.2.4).
- Komanda ljuske se ne gradi od ulaza; ako mora, argumenti idu odvojeno, bez ljuske (ASVS V1.2.5).
- Izlaz se enkoduje po kontekstu (HTML, atribut, URL, JS) na poslednjem koraku, korisnički tekst se prikazuje kao tekst, a HTML iz editora prolazi proverenu biblioteku za čišćenje (ASVS V1.1.2, V1.2.1, V1.2.3, V1.3.1, V3.2.2).
- Korisnički tekst u mailu je enkodovan, a adrese i headeri maila se ne grade od ulaza bez provere (ASVS V1.2.1, V1.3.11).
- Nema `eval`-a ni šablona sastavljenog od ulaza (ASVS V1.3.2, V1.3.7).
- XML parser ne razrešava spoljne entitete, a nepoveren ulaz se deserijalizuje samo uz listu dozvoljenih tipova (ASVS V1.5.1, V1.5.2).
- Svaka površina ima limit: veličina tela, broj stavki, gornja granica paginacije, timeout, i rate limit na anonimnim i skupim rutama (prijava, pretraga, izvoz, upload) (API4:2023, ASVS V2.4.1).
- Upload: veličina se proverava pre obrade, tip po sadržaju (magic bytes), ne po imenu ni `Content-Type`-u, ime i putanju fajla pravi server, a arhiva se proverava po raspakovanoj veličini i broju fajlova pre raspakivanja (ASVS V5.2.1, V5.2.2, V5.2.3, V5.3.2).
- Fajl korisnika se servira kao `attachment`, sa imenom koje zada server i `nosniff`, sa mesta gde se ne izvršava; slika koju je server ponovo kodirao sme inline, sa tačnim tipom slike (ASVS V3.2.1, V3.4.4, V5.3.1, V5.4.1).
- Izvoz u CSV ili tabelu neutrališe ćeliju koja počinje sa `=`, `+`, `-`, `@`, tabom ili NUL-om: inače se formula izvrši kod onoga ko otvori fajl (ASVS V1.2.10).
- Greška vraća opštu poruku bez stack trace-a, upita, putanje i verzija, a neočekivana greška ne pušta zahtev dalje (API8:2023, ASVS V16.5.1, V16.5.3).
- Header koji postavlja proxy (`X-Forwarded-*`, adresa klijenta) prihvata se samo od poznatog proxy-ja: inače klijent lažira adresu i zaobilazi rate limit (ASVS V4.1.3).
- Produkcija nema debug mod, `.git`, listing direktorijuma ni izloženu dokumentaciju internog API-ja (API8:2023, API9:2023, ASVS V13.4.1, V13.4.2, V13.4.5).

### SSRF i spoljni servisi

- URL koji je dao korisnik server poziva samo ako šema, host i port prođu listu dozvoljenih, posle DNS rezolucije bez privatnih, loopback i link-local adresa, i bez praćenja preusmerenja na neproverenu adresu (API7:2023, ASVS V1.3.6, V13.2.4).
- Odgovor spoljnog servisa je nepoveren ulaz: validira se, ima timeout i limit veličine, a pad servisa ne otvara pristup (API10:2023, ASVS V16.5.2).

### Audit bezbednosnih događaja

- Beleži se svaka prijava (uspeh i neuspeh), odbijena autorizacija, promena prava, uloge i lozinke, opoziv sesije, admin akcija i pristup osetljivim podacima: ko (ID, ne ime), šta, kada (UTC) i odakle (ASVS V16.2.1, V16.2.2, V16.3.1, V16.3.2).
- Log ne sadrži lozinku, token, ključ ni telo zahteva; token najviše kao hash ili maskiran (ASVS V16.2.5).
- Upis u log enkoduje ulaz (novi red, kontrolni znakovi), a log je zaštićen od izmene i od čitanja bez prava (ASVS V16.4.1, V16.4.2).

### Privatnost (GDPR, ZZPL)

- Prikuplja se samo podatak koji funkcija stvarno koristi, za navedenu svrhu (GDPR čl. 5(1)(b) i (c), ZZPL čl. 5).
- Svako lično polje je označeno u modelu (atribut, komentar ili katalog) sa svrhom i rokom čuvanja: neoznačeno polje niko ne briše ni ne štiti (GDPR čl. 30, ZZPL čl. 47, ASVS V14.1.1).
- Lično polje ima rok i posao koji ga posle roka briše ili anonimizuje (GDPR čl. 5(1)(e), ZZPL čl. 5, ASVS V14.2.7).
- Posebne vrste podataka (zdravlje, uverenja, biometrija i slično) obrađuju se samo uz pravni osnov, najčešće izričit pristanak koji se može dokazati i povući, i stoje na jednom mestu (GDPR čl. 7 i 9, ZZPL čl. 15 i 17).
- Zahtev lica za pristup i brisanje može da se ispuni: brisanje pokriva i kopije (log aktivnosti, keš, indeks pretrage, izvoz), osim onoga što zakon traži da se čuva (GDPR čl. 15 i 17, ZZPL čl. 26 i 30).
- Lični podaci ne idu u log, error report ni analitiku, a trećoj strani samo kad je potrebno, i tada je ona obrađivač sa ugovorom (GDPR čl. 28 i 32, ZZPL čl. 45 i 50, ASVS V14.2.3).
- Stranica sa ličnim podacima ne učitava skripte, fontove ni piksele sa tuđeg domena, osim onih koje projekat navodi (GDPR čl. 25, ZZPL čl. 42, ASVS V14.2.3).
- Podrazumevana podešavanja dele najmanje: profil nije javan i deljenje je isključeno dok ga korisnik ne uključi (GDPR čl. 25(2), ZZPL čl. 42).
- Odgovor i UI daju najmanje ličnih podataka koliko zadatak traži (maskiran email, delimičan broj) (ASVS V14.2.6).
- Metapodaci iz fajlova koje korisnik pošalje (npr. lokacija u slici) se uklanjaju (ASVS V14.2.8).
- Novo lično polje, nova kategorija podataka ili nova treća strana je pitanje za vlasnika (svrha, osnov, rok); obrada visokog rizika (posebne vrste u velikom obimu, profilisanje) traži procenu uticaja (GDPR čl. 35, ZZPL čl. 54).

## Checklist pre merge-a

- [ ] Nijedan izbor ni tumačenje koje plan i pravila projekta ne određuju nije napravljen bez odgovora vlasnika.
- [ ] Svaka nova ruta i metoda: tačno jedno pravo iz matrice, test prava, a anonimna ruta je na listi.
- [ ] Svaki ID iz URL-a, tela, query-ja ili realtime poziva: upit sa opsegom, test sa objektom iz tuđe granice, 404 za tuđe.
- [ ] Granica nigde ne dolazi iz klijenta; posao, keš, pretraga, izvoz i kanal nose granicu.
- [ ] Ulaz se vezuje za dozvoljena polja te uloge; odgovor i poruka idu kroz projekciju po ulozi.
- [ ] Svako ograničenje koje UI prikazuje (status, rok, kvota, zaključavanje) server sam proverava, sa testom.
- [ ] Prijava, reset i registracija: bez odavanja naloga, sa ograničenjem pokušaja; sesija se opoziva od sledećeg zahteva.
- [ ] Nijedan token, ključ, lozinka ili lični podatak u URL-u, logu, browser storage-u ni telu odgovora.
- [ ] Mutacije: zaštita od CSRF-a, bez GET-a koji menja stanje; CORS sa liste; headeri i `no-store` za lične podatke.
- [ ] Upit parametrizovan, izlaz enkodovan; upload, uvoz, izvoz i spoljni URL prolaze provere iz pravila.
- [ ] Svaka površina ima limit veličine, broja i učestalosti.
- [ ] Bezbednosni događaji idu u audit log, bez tajni i ličnih podataka.
- [ ] Novo lično polje: oznaka, svrha, rok, posao za brisanje i odgovor vlasnika; posebna vrsta podataka: osnov i pristanak.

## Tipične greške

| Klasa | Kako izgleda | Zaštita | ID |
|---|---|---|---|
| BOLA (IDOR) | `GET /orders/{id}` čita po ID-ju bez opsega, pa ko pogodi ID čita tuđu narudžbinu | Upit sa opsegom, test sa tuđim objektom | API1:2023, ASVS V8.2.2 |
| Granica iz klijenta | `tenantId` iz tela ili iz podatka koji je klijent poslao kroz webhook, pa napadač bira tuđu organizaciju | Granica samo iz sesije ili serverskog stanja | API1:2023, ASVS V8.4.1 |
| Provera samo u UI-ju | Dugme sakriveno za ulogu, a ruta otvorena; otkazan nalog i dalje menja podatke | Pravo i ograničenje na serveru, test po ćeliji | API5:2023, ASVS V8.3.1 |
| Mass assignment | `user.update(req.body)` prima i `role` ili `isAdmin` | Ulaz samo sa dozvoljenim poljima | API3:2023, ASVS V8.2.3 |
| Previše podataka u odgovoru | Ceo red korisnika, sa hash-om lozinke, a UI bira šta prikazuje | Projekcija po ulozi na serveru | API3:2023, ASVS V8.2.3 |
| Token u URL-u | Reset link sa tokenom u query-ju završi u logu proxy-ja i u Referer-u | Fragment ili razmena POST-om | ASVS V14.2.1 |
| Token bez opoziva | Pristupni token važi do isteka i posle odjave, promene lozinke ili oduzimanja uloge | Sesija koju server proverava i opoziva | ASVS V7.4.1, V8.3.2 |
| Odavanje naloga | „Pogrešna lozinka“ za postojeći nalog i „Nalog ne postoji“ za ostale | Ista poruka i isto vreme | ASVS V6.3.8 |
| PII i tajne u logu | Log zahteva sa telom, email-om ili `Authorization` headerom | Log bez tela i tajni, maskiranje | ASVS V16.2.5, GDPR čl. 32 |
| SSRF | „Uvezi sliku sa URL-a“ čita `http://169.254.169.254/` i daje ključeve oblaka | Lista dozvoljenih, provera adrese posle DNS-a | API7:2023, ASVS V1.3.6 |
| Upload po imenu | `.jpg` koji je HTML serviran inline izvršava skriptu na domenu aplikacije | Tip po sadržaju, `attachment` i `nosniff` | ASVS V5.2.2, V3.2.1 |
| Neograničen zahtev | `?limit=100000` ili izvoz bez granice obori bazu | Gornja granica i rate limit | API4:2023 |

## Primer: dobro i loše

Izmena narudžbine. Loše: čitanje bilo čije narudžbine, `if` po ulozi koji odaje postojanje, ceo entitet iz tela i ceo red u odgovoru.

```text
handler updateOrder(req):
  order = db.orders.find(req.params.id)                       // anyone's order
  if req.user.role != "admin" and order.ownerId != req.user.id:
    return 403                                                // reveals that the order exists
  order.update(req.body)                                      // client can change ownerId, price, status
  return order                                                // every column, internal ones too
```

Dobro: pravo iz matrice, upit sa opsegom, ulaz sa dozvoljenim poljima i odgovor po ulozi.

```text
route PUT /orders/{id} requires EditOwnOrders                 // one permission, from the matrix

handler updateOrder(req, scope):
  order = db.orders.inScope(scope).where(id == req.params.id).single()   // tenant and owner already in the query
  if order is null: return 404                                // foreign and missing look the same
  input = UpdateOrderInput.parse(req.body)                    // only note and deliveryAddress
  order.apply(input)
  return OrderView.for(scope.role, order)                     // only fields this role may see
```

Zašto je drugo bolje: test sa narudžbinom iz druge organizacije i druge osobe pokriva BOLA jednim slučajem, test po ćeliji matrice pokriva BFLA, a `UpdateOrderInput` nema `ownerId` ni `price`, pa ih telo ne može promeniti. Nazivi su ilustrativni.
