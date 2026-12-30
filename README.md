# Garmin-Dashboard

## Nettsiden «I dag»

Siden ligger i mappen `docs` og er laget for GitHub Pages. Den henter den krypterte filen fra grenen
`data` og låser den opp i nettleseren. Passordfrasen sendes aldri noe sted og lagres ikke av siden.
Nettleserens egen passordlagring kan huske den. Ny henting vises uten at siden må publiseres på nytt.

**Slå på siden:** Settings -> Pages -> Deploy from a branch -> `main` og `/docs`. Alle kan åpne
adressen, men bare den som har frasen, ser dataene.

| Fil | Innhold |
|---|---|
| `docs/beregn.js` | Beregningene og reglene bak anbefalingen. Grensene står samlet i `REGLER` |
| `docs/side.js` | Opplåsing og visning |
| `docs/las_opp.js` | Dekryptering |
| `docs/demo.js` | Oppdiktede data |

Slik regnes tallene. Alt er egne anslag, ikke Garmin-tall:

- **Normalnivå:** medianen av de siste 60 dagene. Normalområdet dekker omtrent to av tre dager. Det
  kreves minst 14 målinger.
- **Dagsform:** avviket fra normalen for HRV (50 %), hvilepuls (30 %) og Body Battery (20 %). 50 er
  normalt. Mangler siste natt, regnes den ikke ut.
- **Belastning:** Garmins belastningstall for øktene de siste 7 dagene, mot snittet av de fire ukene
  før. Mye mer tid på styrke og klatring enn vanlig teller også, fordi puls trolig viser for lite der.
- **Anbefaling:** lav dagsform, kort søvn, høy belastning og en hard økt siste døgn trekker mot roligere
  trening. Usikre data gir aldri råd om en hard økt.

Prøv siden lokalt med `python -m http.server -d docs` og åpne `http://localhost:8000/?demo`. Andre
eksempler er `?demo=sliten` og `?demo=mangler`.

## Daglig henting

Workflowen **Hent Garmin-data** kjører hver morgen kl. 08.17 norsk tid. Den kan også startes for
hånd: Actions -> **Hent Garmin-data** -> **Run workflow**.

- Første gang hentes de siste seks månedene. Deretter hentes nye dager, og de siste 14 dagene på
  nytt for å få med endringer. Endringer i eldre dager blir ikke fanget opp.
- Dataene krypteres og lagres som `garmin.json` i grenen `data`. Grenen har alltid bare én commit.
- Feiler noe underveis, blir kjøringen rød, og de gamle dataene blir liggende urørt.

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
- `heartRateZones`: pulssonene slik de er satt opp nå

Feltnavnene inni hver post er Garmins egne. Navn, bilder, bruker-id og GPS-posisjon lagres ikke.

## Test av Garmin-tilkoblingen

Actions -> **Test Garmin-tilkobling** -> **Run workflow**. Testen bruker secreten
`GARMIN_PERSONAL_API_KEY` og viser bare feltnavn, datatyper og om data finnes.

Koden kan testes uten nøkkel, mot oppdiktede data:

```shell
pip install -r requirements.txt
python -m unittest discover tests
node --test tests/test_beregn.mjs
```
