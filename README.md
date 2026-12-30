# Garmin-Dashboard

## Nettsiden

Siden ligger i mappen `docs` og er laget for GitHub Pages. Den henter den krypterte filen fra grenen
`data` og låser den opp i nettleseren. Passordfrasen sendes aldri noe sted og lagres ikke av siden.
Nettleserens egen passordlagring kan huske den. Ny henting vises uten at siden må publiseres på nytt.

**Slå på siden:** Settings -> Pages -> Deploy from a branch -> `main` og `/docs`. Alle kan åpne
adressen, men bare den som har frasen, ser dataene.

| Fil | Innhold |
|---|---|
| `docs/beregn.js` | Beregningene og reglene bak anbefalingen. Grensene står samlet i `REGLER` |
| `docs/side.js` | Opplåsing, bytte av side og visningen av «I dag» |
| `docs/trening.js` | Beregningene bak «Trening»: økter per uke, øktdetaljer og hva som mangler |
| `docs/trening_side.js`, `docs/graf.js` | Visningen av «Trening» og kurvene |
| `docs/helse.js`, `docs/helse_side.js` | Beregningene og visningen av «Søvn» og «Restitusjon» |
| `docs/felles.js` | Deler og tekster som flere sider bruker, så de alltid sier det samme |
| `docs/las_opp.js` | Dekryptering |
| `docs/demo.js` | Oppdiktede data |

Alle sidene er samme nettside, og delen etter `#` i adressen bestemmer hva som vises. Derfor trengs
frasen bare én gang, helt til du låser, lukker eller laster siden på nytt.

### «I dag»

Slik regnes tallene. Alt er egne anslag, ikke Garmin-tall:

- **HRV og hvilepuls:** snittet av de siste 7 nettene mot de 60 dagene før. Et avvik teller når det er
  større enn et halvt standardavvik. Det kreves minst 4 av 7 netter og 30 av 60 dager.
- **Dagsform:** HRV avgjør. Lav HRV alene er nok til å droppe en hard økt, og høy hvilepuls i tillegg
  gjør utslaget sterkere. Uvanlig høy HRV (over ett standardavvik) er også et mulig varsel, men det
  faglige grunnlaget for det er svakt.
- **Trening:** de siste 7 dagene mot dine egne uker de siste 12 ukene. Mye er over 80 prosent av ukene.
  Styrke og klatring telles i minutter for seg, fordi puls trolig viser for lite der.
- **Belastning:** høy bare når treningen er høy og både HRV og hvilepuls avviker.
- **Anbefaling:** svak dagsform, mye trening, kort søvn og en hard økt siste døgn trekker mot roligere
  trening. Usikre data gir aldri råd om en hard økt. Body Battery vises, men teller ikke.

Nederst på siden kan du se hvor ofte reglene ville slått ut på dagene du har lagret.

### «Trening»

- **Økter per uke:** antall økter per idrett de siste 8 ukene, mandag til søndag. Idretter uten økter i
  perioden er skjult. Snittet regnes av de hele ukene før denne.
- **Idretter:** all sykling samles under Sykling. Alt utenom de fem idrettene havner i Annet.
- **Øktdetaljer:** Garmins egne tall. Siden sier fra når noe viktig mangler.
- **Din vurdering:** anstrengelse (1 til 10) og følelse, hvis du svarte på klokka. Den vises, men
  brukes ikke i belastningen.

### «Søvn»

- **Siste natt:** varighet, score og faser fra Garmin. Varigheten vurderes likt som på «I dag».
- **Snittlinjen:** de siste 7 nettene, minst 4 med data. Netter uten data er hull, aldri null.
- **Leggetid:** når klokka mener du sovnet. Vanlig tid er midten av nettene i perioden du har valgt.
  Grafen viser hvilke netter som er innenfor 30 minutter fra den.
- **Søvngjeld (eget anslag):** Garmins grunnbehov (`sleepNeed.baseline`) ganget med antall netter,
  minus søvnen i de samme nettene. Dupper teller som søvn. Gjelder de siste 14 nettene, og krever minst
  10 med data. Lange netter trekker gjelden ned.

### «Restitusjon»

- **HRV og hvilepuls:** samme funksjon som «I dag» bruker, også for de eldre dagene i grafen.
- **Stress:** Garmins snitt for hele døgnet. Dagen dataene ble hentet, er ikke ferdig og vises ikke.
- **Body Battery:** høyeste verdi per dag, som på «I dag». Vises bare for døgn med registrert søvn.

### Prøv lokalt

Prøv siden lokalt med `python -m http.server -d docs` og åpne `http://localhost:8000/?demo`. Andre
eksempler er `?demo=sliten`, `?demo=hoyhrv` og `?demo=mangler`.

## Daglig henting

Workflowen **Hent Garmin-data** kjører hver morgen kl. 08.17 norsk tid. Den kan også startes for
hånd: Actions -> **Hent Garmin-data** -> **Run workflow**.

- Første gang hentes de siste seks månedene. Deretter hentes nye dager, og de siste 14 dagene på
  nytt for å få med endringer. Endringer i eldre dager blir ikke fanget opp.
- Dataene krypteres og lagres som `garmin.json` i grenen `data`. Grenen har alltid bare én commit.
- Feiler dager eller økter, blir kjøringen rød, og de gamle dataene blir liggende urørt. Feiler bare
  øktdetaljene, lagres resten med en advarsel, og detaljene prøves igjen neste gang.
- Første gang øktdetaljer hentes, kan det ta noen minutter.

Workflowen trenger to secrets (Settings -> Secrets and variables -> Actions):

| Navn | Innhold |
|---|---|
| `GARMIN_PERSONAL_API_KEY` | Personlig API-nøkkel fra Garmin Connect |
| `DASHBOARD_PASSPHRASE` | Lang, tilfeldig passordfrase, for eksempel sju tilfeldige ord |

Alle kan laste ned den krypterte filen og prøve å gjette frasen. Den må derfor være tilfeldig laget,
ikke noe du har funnet på selv. **Bytte frase:** oppdater secreten, start workflowen for hånd og huk
av for å starte på nytt. Data eldre enn seks måneder forsvinner da. Kopier som andre har lastet ned
tidligere, kan fortsatt åpnes med den gamle frasen.

### Innholdet i filen

`docs/las_opp.js` viser hvordan nettleseren låser opp filen. Innholdet er:

- `fetchedAt`: tidspunktet for siste vellykkede henting
- `days`: én post per dato med `sleep`, `hrv`, `restingHeartRate`, `bodyBattery`, `stress`, `vo2Max`
  og `summary`. `null` betyr at data mangler. For `vo2Max` betyr det bare at Garmin ikke har en verdi
  for den dagen.
- `activities`: økter med blant annet `activityTrainingLoad` og `hrTimeInZone_1` til `_5`
- `activityDetails`: detaljer per økt-id. `summary` er Garmins tall, også egen vurdering
  (`directWorkoutRpe`, `directWorkoutFeel`). `laps`, `sets`, `climbs` og `curve` er lest fra øktfilen.
  Kurvene er snitt over minst 10 sekunder. Alle økter har kurver, siden filen ikke blir for stor.
- `heartRateZones`: pulssonene slik de er satt opp nå

Feltnavnene inni hver post er Garmins egne. Navn, bilder, bruker-id og GPS-posisjon lagres ikke.

## Test av Garmin-tilkoblingen

Actions -> **Test Garmin-tilkobling** -> **Run workflow**. Testen bruker secreten
`GARMIN_PERSONAL_API_KEY` og viser bare feltnavn, datatyper og om data finnes.

Koden kan testes uten nøkkel, mot oppdiktede data:

```shell
pip install -r requirements.txt
python -m unittest discover tests
node --test tests/test_beregn.mjs tests/test_trening.mjs tests/test_helse.mjs
```
