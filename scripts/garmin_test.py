"""Tester tilkoblingen til Garmin Connect Personal API.

Loggen er offentlig. Skriptet viser derfor bare feltnavn, datatyper og om data
finnes. Tre ting sørger for det:
  1. All utskrift går gjennom vis(). Vanlig stdout og stderr er slått av.
  2. Feil vises bare som HTTP-kode eller feiltype, aldri med Garmins feiltekst.
  3. Nøkler i svaret som ikke ligner feltnavn (datoer, id-er), blir skjult.
"""

from __future__ import annotations

import io
import logging
import os
import re
import sys
import tempfile
import time
import zipfile
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from garmin_fit_sdk import Decoder, Stream
from garmin_personal_api import (
    GarminPersonalApiClient,
    GarminPersonalApiError,
    HttpError,
    PersonalApiAuthenticator,
)

KEY_NAME = "GARMIN_PERSONAL_API_KEY"
RETRY_WAITS = (30, 120)  # sekunder før andre og tredje forsøk ved midlertidige feil
PAUSE_SECONDS = 1.0  # Garmin oppgir ingen grense for antall kall, så vi går rolig fram
MAX_RANGE_DAYS = 366  # lengste periode vi prøver
DAILY_LOOKBACK = 7  # så mange dager bakover vi leter i endepunkter som gir én dag

_out = sys.stdout
_secrets: list[str] = []


class Stop(Exception):
    """Avslutter testen med en melding som er trygg å vise."""


# --- Trygg utskrift ---------------------------------------------------------


def vis(text: str = "") -> None:
    for secret in _secrets:
        text = text.replace(secret, "[skjult]")
    print(text, file=_out, flush=True)


def safe_name(key: object) -> str:
    """Vis bare nøkler som ligner feltnavn. Datoer, id-er og lignende skjules."""
    text = str(key)
    base = re.sub(r"_\d{1,5}$", "", text)  # f.eks. hrTimeInZone_1
    looks_like_field = re.fullmatch(r"[a-z][A-Za-z0-9_]{0,59}", base)
    if looks_like_field and sum(c.isdigit() for c in base) <= 4:
        return text
    return "<skjult nøkkel>"


def type_name(value: object) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "ja/nei"
    if isinstance(value, int):
        return "heltall"
    if isinstance(value, float):
        return "desimaltall"
    if isinstance(value, (datetime, date)):
        return "tidspunkt"
    if isinstance(value, str):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            return "tekst (dato)"
        if re.match(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:", value):
            return "tekst (tidspunkt)"
        return "tekst"
    return "ukjent type"


def collect_fields(value: object, path: str = "", found: dict | None = None) -> dict:
    """Lag en oversikt {feltsti: datatyper} uten verdier."""
    found = {} if found is None else found
    if isinstance(value, dict):
        if not value:
            found.setdefault(path or "(svar)", set()).add("tomt objekt")
        for key, child in value.items():
            name = safe_name(key)
            collect_fields(child, f"{path}.{name}" if path else name, found)
    elif isinstance(value, (list, tuple)):
        if not value:
            found.setdefault(f"{path}[]", set()).add("tom liste")
        for child in value:
            collect_fields(child, f"{path}[]", found)
    else:
        found.setdefault(path or "(svar)", set()).add(type_name(value))
    return found


def show_fields(title: str, value: object) -> None:
    vis(f"::group::Felter: {title}")
    for path, types in sorted(collect_fields(value).items()):
        vis(f"{path}: {', '.join(sorted(types))}")
    vis("::endgroup::")


# --- Lete i svarene ---------------------------------------------------------


def values_of(value: object, field: str):
    """Finn alle verdier for et feltnavn, uansett hvor dypt det ligger."""
    if isinstance(value, dict):
        for key, child in value.items():
            if key == field:
                yield child
            yield from values_of(child, field)
    elif isinstance(value, (list, tuple)):
        for child in value:
            yield from values_of(child, field)


def is_filled(value: object) -> bool:
    if isinstance(value, dict):
        return any(is_filled(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return any(is_filled(v) for v in value)
    if isinstance(value, str):
        return value.lower() not in ("", "unknown")  # Garmin bruker «unknown» for ukjent øvelse
    return value is not None


def has(value: object, *fields: str) -> bool:
    return any(is_filled(v) for field in fields for v in values_of(value, field))


def has_positive(value: object, *fields: str) -> bool:
    """Som has(), men 0 teller ikke. Brukes der 0 betyr «ikke registrert»."""
    return any(
        isinstance(v, (int, float)) and v > 0 for field in fields for v in values_of(value, field)
    )


# --- Kall til Garmin --------------------------------------------------------


def error_text(error: Exception) -> str:
    """Beskriv en feil uten å ta med feilteksten, som kan inneholde private data."""
    if isinstance(error, HttpError):
        return f"HTTP {int(error.status_code)}"
    if isinstance(error, requests.Timeout):
        return "tidsavbrudd"
    if isinstance(error, requests.ConnectionError):
        return "nettverksfeil"
    return f"feiltype {type(error).__name__}"


def is_temporary(error: Exception) -> bool:
    """Feil som kan gå over av seg selv, slik at det er verdt å prøve igjen."""
    if isinstance(error, HttpError):
        return error.status_code == 429 or error.status_code >= 500
    return isinstance(error, (requests.Timeout, requests.ConnectionError))


def request_token(auth: PersonalApiAuthenticator, key: str) -> str:
    for wait in RETRY_WAITS:
        try:
            return auth.obtain_token(key).access_token
        except (HttpError, requests.RequestException) as error:
            if not is_temporary(error):
                raise
        time.sleep(wait * PAUSE_SECONDS)
    return auth.obtain_token(key).access_token


def call(method, *args, **kwargs):
    """Kall Garmin rolig, med ett nytt forsøk hvis Garmin ber oss vente."""
    for attempt in (1, 2):
        time.sleep(PAUSE_SECONDS)
        try:
            return method(*args, **kwargs)
        except HttpError as error:
            if error.status_code == 401:
                raise Stop(
                    "Garmin avviste tokenet midt i testen (HTTP 401). "
                    "Kjør workflowen på nytt."
                ) from None
            if error.status_code == 429 and attempt == 1:
                time.sleep(60 * PAUSE_SECONDS)
                continue
            raise


def get_token() -> str:
    key = os.environ.pop(KEY_NAME, "").strip()
    if not key:
        raise Stop(
            f"API-nøkkelen mangler. Legg den inn i GitHub under Settings -> Secrets and "
            f"variables -> Actions, med navnet {KEY_NAME}."
        )
    _secrets.append(key)
    # Klienten lagrer alltid tokenet i en fil. Mappen slettes med en gang.
    with tempfile.TemporaryDirectory() as folder:
        with PersonalApiAuthenticator(bearer_token_cache_file=Path(folder) / "t") as auth:
            try:
                token = request_token(auth, key)
            except HttpError as error:
                if error.status_code in (401, 403):
                    raise Stop(
                        f"Garmin godtok ikke API-nøkkelen (HTTP {error.status_code}). Den er "
                        "sannsynligvis utløpt, slettet eller limt inn feil. Lag en ny nøkkel i "
                        f"Garmin Connect og oppdater secreten {KEY_NAME}."
                    ) from None
                raise Stop(
                    f"Fikk ikke token fra Garmin (HTTP {error.status_code}). Det trenger ikke "
                    "være noe galt med nøkkelen. Prøv igjen senere."
                ) from None
            except (UnicodeError, requests.exceptions.InvalidHeader):
                raise Stop(
                    "API-nøkkelen inneholder ugyldige tegn. Kopier den på nytt og oppdater "
                    f"secreten {KEY_NAME}."
                ) from None
            except (requests.RequestException, GarminPersonalApiError) as error:
                raise Stop(f"Fikk ikke token fra Garmin ({error_text(error)}).") from None
    _secrets.append(token)
    return token


# --- Selve testene ----------------------------------------------------------


class Report:
    def __init__(self) -> None:
        self.rows: list[tuple[str, str, str]] = []
        self.ranges: list[tuple[str, str, str]] = []
        self.failed = False

    def add(self, name: str, status: str, note: str = "") -> None:
        self.rows.append((name, status, note))
        vis(f"{name}: {status}{f' ({note})' if note else ''}")

    def found(self, name: str, ok: bool, note: str = "") -> None:
        self.add(name, "data finnes" if ok else "ingen data", note)

    def error(self, name: str, error: Exception) -> None:
        self.failed = True
        self.add(name, "FEIL", error_text(error))


def fetch_daily(method, today: date, *fields: str):
    """Gå bakover dag for dag til vi finner data."""
    result = None
    for back in range(DAILY_LOOKBACK):
        result = call(method, today - timedelta(days=back))
        if has(result, *fields):
            break
    return result


def test_health(api: GarminPersonalApiClient, today: date, report: Report) -> None:
    week_ago = today - timedelta(days=6)
    checks = [
        ("Søvn", lambda: fetch_daily(api.get_daily_sleep, today, "sleepTimeSeconds"),
         [("Søvn", ("sleepTimeSeconds",)),
          ("Søvnscore", ("sleepScores",)),
          ("Søvnfaser", ("deepSleepSeconds", "remSleepSeconds"))]),
        ("HRV", lambda: fetch_daily(api.get_daily_hrv, today, "lastNightAvg"),
         [("HRV", ("lastNightAvg",)), ("HRV normalområde", ("baseline",))]),
        ("Puls", lambda: fetch_daily(api.get_daily_heart_rate, today, "heartRateValues"),
         [("Puls", ("heartRateValues",)), ("Hvilepuls", ("restingHeartRate",))]),
        ("Body Battery", lambda: call(api.get_daily_body_battery, week_ago, today),
         [("Body Battery", ("bodyBatteryValuesArray", "charged"))]),
        ("Stress", lambda: call(api.get_daily_stress, week_ago, today),
         [("Stress", ("values",))]),
        ("Pulssoner (oppsett)", lambda: call(api.get_heart_rate_zones),
         [("Pulssoner (oppsett)", ("zone1Floor",))]),
        ("Daglig sammendrag", lambda: call(api.get_daily_summaries, week_ago, today),
         [("Daglig sammendrag", ("wellnessChronology", "heartRate", "stress"))]),
        ("VO2 max per dag",
         lambda: call(api.get_daily_vo2_max, today - timedelta(days=89), today),
         [("VO2 max per dag", ("vo2MaxValue", "vo2MaxPreciseValue"))]),
    ]
    for title, fetch, parts in checks:
        try:
            result = fetch()
        except (requests.RequestException, GarminPersonalApiError, ValueError) as error:
            for name, _ in parts:
                report.error(name, error)
            continue
        for name, fields in parts:
            report.found(name, has(result, *fields), f"felt: {', '.join(fields)}")
        show_fields(title, result)


def is_strength(activity: dict) -> bool:
    types = values_of(activity.get("activityType"), "typeKey")
    return any("strength" in str(t) for t in types) or has(activity, "summarizedExerciseSets")


def test_activities(api: GarminPersonalApiClient, today: date, report: Report) -> None:
    start = today - timedelta(days=364)
    activities: list[dict] = []
    try:
        for page in range(5):
            batch = call(api.search_activities, start=page * 100, limit=100,
                         start_date=start, end_date=today) or []
            activities += batch
            if len(batch) < 100 or any(is_strength(a) for a in batch):
                break
    except (requests.RequestException, GarminPersonalApiError, ValueError) as error:
        report.error("Aktiviteter", error)
        return

    report.found("Aktiviteter", bool(activities), "siste 365 dager")
    if not activities:
        return
    show_fields("Aktivitetsliste", activities)
    report.found("Tid i pulssoner per økt", has(activities, "hrTimeInZone_1"),
                 "felt: hrTimeInZone_1 til _5")
    report.found("Treningsbelastning per økt", has(activities, "activityTrainingLoad"),
                 "felt: activityTrainingLoad")
    report.found("VO2 max per økt", has_positive(activities, "vO2MaxValue"), "felt: vO2MaxValue")

    try:
        show_fields("Øktdetaljer", call(api.get_activity, activities[0]["activityId"]))
        report.add("Øktdetaljer", "data finnes")
    except (requests.RequestException, GarminPersonalApiError, ValueError, KeyError) as error:
        report.error("Øktdetaljer", error)

    test_strength(api, [a for a in activities if is_strength(a)], report)


def test_strength(api: GarminPersonalApiClient, sessions: list[dict], report: Report) -> None:
    if not sessions:
        report.add("Styrkesett", "ikke testet", "fant ingen styrkeøkter")
        return
    summaries = [a.get("summarizedExerciseSets") for a in sessions]
    report.found("Styrke: øvelser og sett (sammendrag)", has(summaries, "category", "sets"))
    report.found("Styrke: repetisjoner (sammendrag)", has_positive(summaries, "reps"))
    report.found("Styrke: vekt (sammendrag)", has_positive(summaries, "maxWeight"))
    show_fields("Styrkesett (sammendrag)", summaries)

    try:
        sets = read_fit_sets(call(api.download_activity, sessions[0]["activityId"]))
    except Exception as error:  # FIT-leseren kan gi mange slags feil
        report.error("Styrke: hvert enkelt sett (FIT-fil)", error)
        return
    report.found("Styrke: hvert enkelt sett (FIT-fil)", bool(sets), "nyeste styrkeøkt")
    if sets:
        report.found("Styrke: øvelse per sett (FIT-fil)", has(sets, "category"))
        report.found("Styrke: repetisjoner per sett (FIT-fil)", has_positive(sets, "repetitions"))
        report.found("Styrke: vekt per sett (FIT-fil)", has_positive(sets, "weight"))
        show_fields("Styrkesett (FIT-fil)", sets)


def read_fit_sets(content: bytes) -> list[dict]:
    """Les sett-meldingene fra FIT-filen i minnet. Ingenting lagres på disk."""
    sets: list[dict] = []
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        for name in archive.namelist():
            if name.lower().endswith(".fit"):
                stream = Stream.from_byte_array(bytearray(archive.read(name)))
                messages, _errors = Decoder(stream).read()
                sets += messages.get("set_mesgs", [])
    return sets


def test_ranges(api: GarminPersonalApiClient, today: date, report: Report) -> None:
    endpoints = [
        ("Søvn", api.get_daily_sleep_summaries),
        ("HRV", api.get_daily_hrv_summaries),
        ("Body Battery", api.get_daily_body_battery),
        ("Stress", api.get_daily_stress),
        ("Daglig sammendrag (med hvilepuls)", api.get_daily_summaries),
        ("VO2 max", api.get_daily_vo2_max),
        ("Aktiviteter", lambda s, e: api.search_activities(limit=1, start_date=s, end_date=e)),
    ]
    for name, method in endpoints:
        limit, covers = find_max_days(method, today)
        report.ranges.append((name, limit, covers))
        vis(f"Maks dager per forespørsel, {name}: {limit}. Svaret dekker hele perioden: {covers}")
    for name in ("Søvndetaljer", "HRV gjennom natten", "Puls gjennom dagen"):
        report.ranges.append((name, "1 (endepunktet tar bare én dato)", "-"))


def find_max_days(method, today: date) -> tuple[str, str]:
    """Finn grensen ved halvering. HTTP 400 tolkes som «for lang periode»."""

    def attempt(days: int):
        try:
            return True, call(method, today - timedelta(days=days - 1), today)
        except HttpError as error:
            if error.status_code == 400:
                return False, None
            raise

    try:
        ok, best = attempt(1)
        if not ok:
            return "ukjent (selv 1 dag ga HTTP 400)", "-"
        low, high = 1, MAX_RANGE_DAYS + 1  # low virker, high er ikke bekreftet
        days = MAX_RANGE_DAYS
        while high - low > 1:
            ok, result = attempt(days)
            if ok:
                low, best = days, result
            else:
                high = days
            days = (low + high) // 2
    except (requests.RequestException, GarminPersonalApiError, ValueError) as error:
        return f"ukjent ({error_text(error)})", "-"

    limit = f"minst {low}" if low == MAX_RANGE_DAYS else str(low)
    return limit, covers_period(best, today - timedelta(days=low - 1), low)


def covers_period(result: object, start: date, days: int) -> str:
    """Et svar kan være avkortet selv om Garmin godtar perioden."""
    dates = [str(v)[:10] for f in ("calendarDate", "date") for v in values_of(result, f)]
    if not dates:
        return "ukjent"
    margin = start + timedelta(days=days // 10)
    return "ja" if min(dates) <= margin.isoformat() else "usikkert, eldste dager mangler"


# --- Oppsummering -----------------------------------------------------------


def write_summary(report: Report) -> None:
    lines = ["## Test av Garmin-tilkobling", "", "Tilkobling og token: OK", "",
             "| Data | Resultat | Merknad |", "|---|---|---|"]
    lines += [f"| {a} | {b} | {c} |" for a, b, c in report.rows]
    lines += ["", "| Data | Maks dager per forespørsel | Svaret dekker hele perioden |",
              "|---|---|---|"]
    lines += [f"| {a} | {b} | {c} |" for a, b, c in report.ranges]
    lines += ["", "Feltnavn og datatyper ligger i loggen til steget «Test tilkoblingen»."]
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        text = "\n".join(lines) + "\n"
        for secret in _secrets:
            text = text.replace(secret, "[skjult]")
        Path(path).write_text(text, encoding="utf-8")


def run() -> int:
    today = datetime.now(ZoneInfo("Europe/Oslo")).date()
    report = Report()
    with GarminPersonalApiClient(get_token()) as api:
        vis("Tilkobling og token: OK")
        test_health(api, today, report)
        test_activities(api, today, report)
        test_ranges(api, today, report)
    write_summary(report)
    if report.failed:
        vis("::error::Tilkoblingen virker, men minst én datatype ga feil. Se linjene med FEIL.")
        return 1
    vis("Ferdig. Alle endepunktene svarte.")
    return 0


def main() -> int:
    logging.disable(logging.CRITICAL)
    with open(os.devnull, "w") as nowhere:
        old = sys.stdout, sys.stderr
        sys.stdout = sys.stderr = nowhere
        try:
            return run()
        except Stop as stop:
            vis(f"::error::{stop}")
        except Exception as error:  # vis aldri feilteksten eller en traceback
            line = error.__traceback__.tb_next.tb_lineno if error.__traceback__.tb_next else 0
            vis(f"::error::Uventet feil ({type(error).__name__}, linje {line}). "
                "Detaljer er skjult fordi loggen er offentlig.")
        finally:
            sys.stdout, sys.stderr = old
    return 1


if __name__ == "__main__":
    sys.exit(main())
