# Garmin-Dashboard

## Test av Garmin-tilkoblingen

Actions -> **Test Garmin-tilkobling** -> **Run workflow**. Testen bruker secreten
`GARMIN_PERSONAL_API_KEY` og viser bare feltnavn, datatyper og om data finnes.

Koden kan testes uten nøkkel, mot oppdiktede data:

```shell
pip install -r requirements.txt
python -m unittest discover tests
```
