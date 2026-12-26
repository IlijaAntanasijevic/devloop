---
name: code-quality
description: "Opšta pravila, checklist i tipične greške za kvalitet koda bilo kog projekta - KISS, YAGNI, DRY, SOLID, design patterni samo za postojeći problem i anti-obrasci, slojevi i granice, greške, transakcije i sporedni efekti posle commit-a, konkurentnost, N+1, paginacija, indeksi, brisanje, vreme i zone, novac, idempotentnost, masovne operacije, frontend stanja, pristupačnost po WCAG 2.2, prevodi i budžet bundle-a. Koristi ga uvek kad pišeš, menjaš, refaktorišeš ili pregledaš kod, klasu, servis, handler, upit, migraciju, komponentu ili formu, čak i kad zadatak deluje mali (nova funkcija, novo polje, nova lista, novo dugme), i kad implementer, critic ili reviewer-arch radi na feature-u."
---

# code-quality

Čuva projekat od koda koji je teži nego što zadatak traži, od apstrakcija bez razloga, od pravila koje živi na tri mesta, od podataka koje pokvari trka ili polovična transakcija, od sporih upita i od ekrana koji ne radi bez miša ili kad server vrati grešku.

**Pravila projekta imaju prednost.** Ako se pravilo projekta i ovaj skill razilaze, važi projekat. Kad nije jasno da li projekat namerno odstupa, to je pitanje za vlasnika, ne nalaz. Svako pravilo ovde je jedna rečenica sa razlogom i, gde postoji, standardnim ID-jem: WCAG 2.2 (`WCAG 2.4.7`), ASVS 5.0 (`ASVS V2.3.3`), SOLID po slovu. Nalaz sme da navede taj ID; ID koji ovde ne postoji ne izmišlja.

Van ovog skilla: testovi, CI, git, release i operativa su u `devloop:quality-ops`; bezbednost i privatnost u `devloop:security-privacy`; tehnologija i domen projekta u skillovima projekta.

## Kada se koristi

- Nov ili izmenjen kod: klasa, modul, servis, handler, funkcija.
- Refaktor, nova apstrakcija ili obrazac.
- Upit, transakcija, migracija, pozadinski posao, poziv spoljnog servisa.
- Komponenta, forma, stranica, tekst za korisnika.
- Implementacija (implementer), napad (critic) i review (reviewer-arch).

## Pravila

- Ne biraš sam: svaka nejasnoća i svaki izbor između dve ili više mogućnosti, i ime, raspored fajlova ili pomoćna funkcija, ide vlasniku kao pitanje sa ponuđenim odgovorima (interaktivno AskUserQuestion, u debate loop-u `questions`), osim onog što plan, pravilo projekta, postojeći kod ili odluka vlasnika jednoznačno određuju.

### Principi

- KISS: najjednostavnije rešenje koje radi ceo zadatak; složenost se plaća pri svakom čitanju.
- YAGNI: apstrakcija, opcija, parametar ili sloj koji plan ne traži je višak, jer se održava a ne koristi.
- DRY: pravilo i znanje postoje na jednom mestu; kod koji slučajno izgleda isto, a menja se iz različitih razloga, nije dupliranje.
- Novi kod prati postojeće obrasce, imena i raspored projekta; drugi način za istu stvar je dupliranje.
- Ime kaže nameru, funkcija radi jednu stvar, a komentar objašnjava zašto, ne šta.
- Nema mrtvog ni zakomentarisanog koda: istorija je u git-u.

### SOLID

- SRP: klasa ili modul ima jedan razlog za promenu; kad se menja iz dva razloga, dve izmene se sudaraju.
- OCP: kad varijanti ponašanja već ima više, nova se dodaje novim kodom (npr. nova strategija), a ne još jednom granom istog `switch`-a na više mesta; unapred se ne otvara ništa.
- LSP: podtip ispunjava ugovor nadtipa (ne baca „nije podržano“, ne traži više, ne vraća manje); inače svaki pozivalac mora da zna podtip.
- ISP: interfejs je mali i skrojen po klijentu; veliki interfejs tera implementacije na prazne metode.
- DIP: domen zavisi od apstrakcije koju sam definiše za spoljne stvari (baza, mail, sat, spoljni API), a implementacija je na ivici; apstrakcija bez spoljne granice je višak (YAGNI).

### Design patterni

- Obrazac se uvodi samo za problem koji kod već ima, a ne za problem koji bi mogao doći, i imenuje se u kodu ili PR-u.
- Strategy: više varijanti istog ponašanja koje se biraju u toku rada (način obračuna, kanal slanja).
- Adapter: spoljni servis ili biblioteka iza interfejsa domena, da domen ne zavisi od njihovog oblika.
- Factory: pravljenje objekta po pravilima ili varijantama koje ne pripadaju pozivaocu.
- Decorator: dodatno ponašanje oko istog interfejsa (keš, ponavljanje, log), bez menjanja jezgra.
- Observer ili domenski događaji: više nezavisnih reakcija na jedan događaj, izvršene posle commit-a.
- Anti-obrasci: globalni Singleton sa stanjem, Service Locator, interfejs sa jednom implementacijom bez spoljne granice, generički repository koji samo prosleđuje ORM, klasa `Manager`, `Helper` ili `Util` bez jasne odgovornosti, nasleđivanje radi deljenja koda umesto kompozicije.

### Slojevi i granice

- Zavisnosti idu ka domenu: domen ne zna za HTTP, bazu ni framework, a granice čuva test arhitekture ili lint kad projekat ima slojeve.
- Ulazni sloj (ruta, kontroler, handler) samo prevodi zahtev i odgovor; poslovno pravilo je u domenu ili aplikacionom sloju, da ga ne zaobiđe drugi ulaz (posao, uvoz).
- Spoljni servis se poziva kroz adapter, sa timeout-om i ograničenim ponavljanjem; njegov pad ne ruši ono što ga ne treba (ASVS V16.5.2).
- Očekivana poslovna greška je vrednost ili tip sa kodom, a neočekivanu hvata jedan globalni handler; prazan `catch` i greška koja pušta zahtev dalje ne postoje (ASVS V16.5.3).

### Podaci

- Jedan zahtev je jedna transakcija, a sporedni efekti (mail, poruka, webhook) idu posle commit-a ili kroz outbox: inače mail ode za izmenu koja je vraćena (ASVS V2.3.3).
- Istovremene izmene istog reda se otkrivaju (verzija reda) ili sprečavaju uslovnim upisom, nikad „pročitaj, proveri, upiši“ bez zaštite (ASVS V2.3.4).
- Lista se čita jednim upitom (join ili batch) i projekcijom samo potrebnih kolona, bez upita po stavci (N+1).
- Svaka lista ima paginaciju sa gornjom granicom, a velika lista keyset paginaciju: offset na dubokoj strani čita sve redove pre nje.
- Nov upit po filteru ili sortu dobija indeks u istoj migraciji.
- Brisanje sa zavisnim podacima je eksplicitno (redosled, soft delete ili zabrana), nikad slepo kaskadno.
- Vreme se čuva u UTC, a prikazuje u zoni korisnika ili mesta; lokalno vreme događaja čuva se zajedno sa zonom (ISO 8601).
- Novac je decimal ili ceo broj najmanje jedinice, nikad float.
- Ponovljen zahtev (dupli klik, retry mreže) ne pravi dupli zapis: ključ idempotentnosti ili jedinstveni indeks.
- Masovna izmena ide jednim upitom ili u serijama, ne red po red u petlji sa upisom po redu.

### Frontend

- Svaki prikaz podataka ima stanje učitavanja, praznog i greške.
- Greška sa servera ide uz polje kad se odnosi na polje, inače kao opšta poruka, i kaže šta da korisnik uradi (WCAG 3.3.1, WCAG 3.3.3).
- Kontrole su pristupačne: semantički elementi ili ARIA sa imenom i ulogom, rad tastaturom, vidljiv fokus i labela za svako polje (WCAG 2.1.1, WCAG 2.4.7, WCAG 3.3.2, WCAG 4.1.2).
- Kontrast teksta je bar 4.5:1, a kontrolâ i grafike 3:1, i boja nije jedini nosilac informacije (WCAG 1.4.1, WCAG 1.4.3, WCAG 1.4.11).
- Fokus ne nestaje ispod lepljivog headera ili dijaloga (WCAG 2.4.11).
- Meta za klik je bar 24×24 CSS piksela, a prevlačenje ima alternativu bez prevlačenja (WCAG 2.5.7, WCAG 2.5.8).
- Poruka o statusu (sačuvano, greška) se najavljuje čitaču ekrana bez pomeranja fokusa (WCAG 4.1.3).
- Tekst za korisnika je u prevodima, ne u kodu, a datumi, brojevi i valute se formatiraju po lokalu i zoni.
- Podaci sa servera su u kešu upita na klijentu, ne kopirani u lokalno stanje: dve kopije se raziđu.
- Validacija u formi je udobnost, a istinu daje server; nesačuvan rad upozorava pri napuštanju.
- Bundle ima budžet, rute se učitavaju lenjo, a slike imaju dimenzije i lenjo učitavanje.

## Checklist pre merge-a

- [ ] Nijedan izbor ni tumačenje koje plan i pravila projekta ne određuju nije napravljen bez odgovora vlasnika.
- [ ] Nema apstrakcije, opcije ni sloja koji plan ne traži; nema dupliranog pravila.
- [ ] Svaki uveden obrazac rešava problem koji kod već ima; nijedan anti-obrazac iz liste.
- [ ] Domen ne zavisi od framework-a ni baze; ulazni sloj nema poslovno pravilo.
- [ ] Jedna transakcija po zahtevu; mail, poruke i webhook-ovi posle commit-a ili kroz outbox.
- [ ] Istovremena izmena je otkrivena ili sprečena; ponovljen zahtev ne pravi duplikat.
- [ ] Nijedan N+1; lista ima gornju granicu i indeks.
- [ ] Vreme u UTC sa zonom za prikaz; novac bez float-a.
- [ ] Ekran ima stanja učitavanja, praznog i greške; greška je uz polje.
- [ ] Tastatura, fokus, labele, kontrast i najava statusa rade (WCAG 2.2 AA).
- [ ] Tekst je u prevodima; bundle je u budžetu.

## Tipične greške

| Klasa | Kako izgleda | Zaštita | ID |
|---|---|---|---|
| Apstrakcija bez razloga | `IOrderService` sa jednom implementacijom, `OrderServiceFactory` i `OrderManager` za jedan upit | Direktan kod dok se ne pojavi druga varijanta ili spoljna granica | YAGNI, DIP |
| Pravilo na tri mesta | Isti uslov „faktura je zaključana“ u kontroleru, poslu i UI-ju, pa se jedan zaboravi pri izmeni | Pravilo u domenu, ostali ga pozivaju | DRY |
| Bog-klasa | `UserService` od 2000 redova menja se za prijavu, profil, naplatu i izveštaje | Podela po razlogu za promenu | SRP |
| Mail u transakciji | Mail ode, pa transakcija padne; korisnik dobije potvrdu za ono čega nema | Posle commit-a ili outbox | ASVS V2.3.3 |
| Trka „pročitaj, proveri, upiši“ | Dva zahteva istovremeno vide slobodno mesto i oba ga uzmu | Uslovni upis ili verzija reda | ASVS V2.3.4 |
| N+1 | Lista od 500 narudžbina pravi 501 upit | Join ili batch, projekcija | — |
| Vreme bez zone | Termin u 9:00 pomeri se za sat posle promene vremena | UTC uz zonu za prikaz | — |
| Float za novac | `0.1 + 0.2` u zbiru fakture | Decimal ili najmanja jedinica | — |
| Div kao dugme | `<div onClick>` bez tastature i uloge | Semantički element | WCAG 2.1.1, WCAG 4.1.2 |
| Tiha greška | `catch {}` posle neuspelog upisa, UI kaže „sačuvano“ | Greška do korisnika, globalni handler | ASVS V16.5.3 |

## Primer: dobro i loše

Potvrda narudžbine. Loše: upit po stavci, mail u transakciji, „pročitaj, proveri, upiši“ i greška koja se guta.

```text
handler confirmOrder(orderId):
  begin transaction
  order = db.orders.get(orderId)
  for item in order.items:
    product = db.products.get(item.productId)     // N+1
    if product.stock >= item.qty:                  // check, then write: two requests both pass
      product.stock -= item.qty
      db.save(product)
  mail.send(order.customerEmail, "Order confirmed") // sent even if commit fails
  commit
  try: analytics.track(order) catch: pass          // silent failure
```

Dobro: jedan upit, uslovni upis, jedna transakcija i mail kroz outbox posle commit-a.

```text
handler confirmOrder(orderId):
  in one transaction:
    order = db.orders.withItems().get(orderId)                  // one query
    for item in order.items:
      updated = db.execute("UPDATE products SET stock = stock - :qty
                            WHERE id = :id AND stock >= :qty", item)   // conditional write
      if updated == 0: return Error("order.out_of_stock")       // expected business error with a code
    order.confirm()
    outbox.add(OrderConfirmed(order.id))                        // mail and analytics after commit
```

Zašto je drugo bolje: dva istovremena zahteva ne mogu da prodaju istu zalihu, mail ide samo za potvrđenu narudžbinu, a broj upita ne raste sa brojem stavki. Nazivi su ilustrativni.
