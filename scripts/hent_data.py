"""Henter Garmin-data, slår dem sammen med de gamle og skriver én kryptert fil.

Bruk: python scripts/hent_data.py NY_FIL [GAMMEL_FIL]

  * Uten gammel fil hentes de siste seks månedene.
  * Med gammel fil hentes dagene siden sist, pluss de siste 14 dagene på nytt. Slik kommer
    også dager som ble endret eller synkronisert sent, med.
  * Feiler ett av kallene for dager og økter, skrives ingen fil. Da blir de gamle dataene liggende.
  * Feiler øktdetaljene, lagres resten likevel. Detaljene som mangler, prøves igjen neste gang.

Loggen er offentlig. All utskrift går gjennom vis(), og ingen verdier skrives ut.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from garmin_personal_api import GarminPersonalApiClient, GarminPersonalApiError

import garmin_test
from garmin_test import RETRY_WAITS, Stop, error_text, get_token, is_temporary, vis
from fit_fil import read_fit
from kryptering import WrongPassphrase, decrypt, encrypt, is_strong_enough

PASSPHRASE_NAME = "DASHBOARD_PASSPHRASE"
OSLO = ZoneInfo("Europe/Oslo")
VERSION = 1
FIRST_FETCH_DAYS = 184  # seks måneder
REFETCH_DAYS = 14
PAGE_SIZE = 100
PAUSE_SECONDS = 1.0

# Trengs ikke i dashboardet, så de lagres ikke engang kryptert: navn, bilder, id-er og posisjon.
REMOVE = {
    "ownerId", "ownerDisplayName", "ownerFullName", "ownerProfileImageUrlSmall",
    "ownerProfileImageUrlMedium", "ownerProfileImageUrlLarge", "userProfilePK", "userProfilePk",
    "userId", "deviceId", "startLatitude", "startLongitude", "endLatitude", "endLongitude",
    "locationName", "comments", "activityLikeAuthors", "activityLikeDisplayNames",
    "activityLikeFullNames", "activityLikeProfileImageUrls",
}


# --- Kall til Garmin --------------------------------------------------------


def call(name: str, method, *args, **kwargs):
    """Kall Garmin rolig. Prøv igjen ved feil som kan gå over av seg selv."""
    for wait in (*RETRY_WAITS, None):
        time.sleep(PAUSE_SECONDS)
        try:
            return method(*args, **kwargs)
        except (requests.RequestException, GarminPersonalApiError, ValueError) as error:
            if not is_temporary(error) or wait is None:
                stop = Stop(f"Klarte ikke å hente {name} fra Garmin ({error_text(error)}).")
                # Gjelder feilen bare dette ene svaret, og ikke tilgangen eller Garmin som helhet?
                status = getattr(error, "status_code", None)
                stop.only_this = not is_temporary(error) and status not in (401, 403)
                raise stop from None
            time.sleep(wait * PAUSE_SECONDS)


def periods(start: date, end: date, max_days: int):
    """Del en lang periode i biter som Garmin godtar."""
    while start <= end:
        stop = min(start + timedelta(days=max_days - 1), end)
        yield start, stop
        start = stop + timedelta(days=1)


def clean(value: object) -> object:
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()
                if k not in REMOVE and not k.lower().endswith(("latitude", "longitude"))}
    if isinstance(value, list):
        return [clean(v) for v in value]
    return value


def rows_from(name: str, answer: object, wrapper: str | None = None) -> list[dict]:
    """Hent radene ut av svaret. Stopp hvis svaret ser annerledes ut enn ventet."""
    if answer is None:  # Garmin svarer tomt når det ikke finnes data
        return []
    if wrapper is not None:
        answer = answer.get(wrapper) if isinstance(answer, dict) else None
    if not isinstance(answer, list) or not all(isinstance(row, dict) for row in answer):
        raise Stop(f"Garmin svarte med et ukjent format for {name}. Koden må oppdateres.")
    return answer


# --- Én funksjon per datatype: rad fra Garmin -> det vi lagrer ----------------
# None betyr at dagen mangler data.


def positive(value: object) -> bool:
    return isinstance(value, (int, float)) and value > 0


def sleep_day(row: dict):
    return row if positive(row.get("sleepTimeSeconds")) else None


def hrv_day(row: dict):
    return row if positive(row.get("lastNightAvg")) else None


def body_battery_day(row: dict):
    return row if positive(row.get("charged")) or positive(row.get("drained")) else None


def stress_day(row: dict):
    values = row.get("values") or {}
    return values if positive(values.get("overallStressLevel")) else None


def vo2_day(row: dict):
    sports = {k: row[k] for k in ("generic", "cycling") if row.get(k)}
    return sports or None


def summary_day(row: dict):
    parts = {k: row[k] for k in ("heartRate", "bodyBattery", "stress") if row.get(k)}
    return parts or None


def row_date(row: dict) -> object:
    return row.get("calendarDate") or row.get("date")


def vo2_date(row: dict) -> object:
    return row_date(row.get("generic") or row.get("cycling") or {})


# (navn i filen, navn i loggen, metode i klienten, maks dager per kall, innpakning, rad, dato)
# Grensene er målt med ekte data i «Test Garmin-tilkobling».
DAILY = [
    ("sleep", "søvn", "get_daily_sleep_summaries", 31, None, sleep_day, row_date),
    ("hrv", "HRV", "get_daily_hrv_summaries", 366, "hrvSummaries", hrv_day, row_date),
    ("summary", "daglig sammendrag", "get_daily_summaries", 366, "data", summary_day, row_date),
    ("bodyBattery", "Body Battery", "get_daily_body_battery", 31, None, body_battery_day,
     row_date),
    ("stress", "stress", "get_daily_stress", 28, None, stress_day, row_date),
    ("vo2Max", "VO2 max", "get_daily_vo2_max", 366, None, vo2_day, vo2_date),
]
DAY_FIELDS = [key for key, *_ in DAILY] + ["restingHeartRate"]


def fetch_days(api: GarminPersonalApiClient, start: date, end: date, first: bool) -> dict:
    """Gir {dato: {datatype: data eller None}} for alle dagene i perioden."""
    count = (end - start).days + 1
    days = {
        (start + timedelta(days=n)).isoformat(): dict.fromkeys(DAY_FIELDS) for n in range(count)
    }
    for key, name, method, max_days, wrapper, convert, find_date in DAILY:
        for first_day, last_day in periods(start, end, max_days):
            answer = call(name, getattr(api, method), first_day, last_day)
            for row in rows_from(name, answer, wrapper):
                value = convert(row)
                if value is None:
                    continue
                day = find_date(row)
                if not isinstance(day, str):
                    raise Stop(f"Fant ikke datoen i svaret for {name}. Koden må oppdateres.")
                if day[:10] in days:
                    days[day[:10]][key] = clean(value)
        report(name, any(day[key] for day in days.values()), first)
    for day in days.values():
        resting = ((day["summary"] or {}).get("heartRate") or {}).get("restingValue")
        day["restingHeartRate"] = resting if positive(resting) else None
    report("hvilepuls", any(day["restingHeartRate"] for day in days.values()), first)
    return days


def fetch_activities(api: GarminPersonalApiClient, start: date, end: date, first: bool) -> list:
    name = "aktiviteter"
    found: dict = {}
    offset = 0
    while True:
        batch = rows_from(name, call(name, api.search_activities, start=offset, limit=PAGE_SIZE,
                                     start_date=start, end_date=end))
        for activity in batch:
            if not activity.get("activityId") or not isinstance(activity.get("startTimeLocal"), str):
                raise Stop("En aktivitet mangler id eller starttid. Koden må oppdateres.")
            found[activity["activityId"]] = clean(activity)
        if len(batch) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
    activities = list(found.values())
    report(name, bool(activities), first)
    report("treningsbelastning per økt",
           any(a.get("activityTrainingLoad") is not None for a in activities), first)
    report("tid i pulssoner per økt",
           any(a.get("hrTimeInZone_1") is not None for a in activities), first)
    return activities


def fetch_details(api: GarminPersonalApiClient, activities: list, old: dict, start: date) -> dict:
    """Gir {økt-id: detaljer}. Henter det som mangler, og nye tall for økter i perioden.

    Nyere økter hentes på nytt fordi du kan legge inn egen vurdering i etterkant. Selve
    øktfilen endrer seg ikke, så den lastes bare ned én gang.
    """
    details = {}
    stopped = False
    for activity in reversed(activities):  # nyeste først
        key, day = str(activity["activityId"]), activity["startTimeLocal"][:10]
        before = old.get(key)
        if not stopped and (before is None or day >= start.isoformat()):
            try:
                before = fetch_detail(api, activity["activityId"], before)
            except Stop as stop:
                stopped = True
                vis(f"::warning title=Øktdetaljer mangler::{stop} Resten lagres. Detaljene prøves "
                    "igjen neste gang.")
        if before is not None:
            details[key] = before
    if not stopped:
        vis("øktdetaljer: hentet")
    return details


def fetch_detail(api: GarminPersonalApiClient, activity_id: int, before: dict | None) -> dict:
    answer = call_or_none("øktdetaljer", api.get_activity, activity_id)
    summary = (answer or {}).get("summaryDTO") if isinstance(answer, dict) else None
    detail = dict(before or {})
    if isinstance(summary, dict):
        detail["summary"] = {k: v for k, v in clean(summary).items() if v is not None}
    if detail.get("file") != "ok":
        content = call_or_none("øktfil", api.download_activity, activity_id)
        detail.update({"file": "mangler"} if content is None else read_fit(content))
    return detail


def call_or_none(name: str, method, activity_id: int):
    """None når Garmin ikke har akkurat dette for økten, for eksempel ved manuelle økter."""
    try:
        return call(name, method, activity_id)
    except Stop as stop:
        if stop.only_this:
            return None
        raise


def report(name: str, has_data: bool, first: bool) -> None:
    """Hver dag vises bare OK. Om data finnes, sies bare ved første henting av seks måneder."""
    vis(f"{name}: hentet" + ("" if has_data or not first else ", men ingen data i perioden"))


# --- Slå sammen gammelt og nytt ----------------------------------------------


def merge(old: dict | None, days: dict, activities: list, zones: list, now: datetime) -> dict:
    start = min(days)
    all_days = dict(old["days"]) if old else {}
    for day, fresh in days.items():
        before = all_days.get(day, {})
        # Et tomt svar sletter aldri data vi allerede har.
        all_days[day] = {k: before.get(k) if v is None else v for k, v in fresh.items()}
    # Økter i perioden byttes ut, slik at økter du sletter hos Garmin, også forsvinner her.
    kept = [a for a in old["activities"] if a["startTimeLocal"][:10] < start] if old else []
    return {
        "version": VERSION,
        "fetchedAt": now.isoformat(timespec="seconds"),
        "days": dict(sorted(all_days.items())),
        "activities": sorted(kept + activities, key=lambda a: a["startTimeLocal"]),
        "heartRateZones": zones or (old["heartRateZones"] if old else []),
    }


# --- Passordfrase og filer ---------------------------------------------------


def get_passphrase() -> str:
    passphrase = os.environ.pop(PASSPHRASE_NAME, "")
    where = (f"GitHub under Settings -> Secrets and variables -> Actions, med navnet "
             f"{PASSPHRASE_NAME}")
    if not passphrase.strip():
        raise Stop(f"Passordfrasen mangler. Legg den inn i {where}.")
    garmin_test._secrets.append(passphrase.strip())
    if not is_strong_enough(passphrase):
        raise Stop(f"Passordfrasen er for kort eller for enkel. Lag en ny med minst seks "
                   f"tilfeldige ord, og oppdater den i {where}.")
    return passphrase


def read_old(path: Path, passphrase: str) -> dict:
    try:
        old = decrypt(json.loads(path.read_text(encoding="utf-8")), passphrase)
    except WrongPassphrase:
        raise Stop(
            f"Passordfrasen i {PASSPHRASE_NAME} passer ikke til de lagrede dataene. Har du byttet "
            "frase med vilje? Start workflowen for hånd og huk av for å starte på nytt."
        ) from None
    except (ValueError, KeyError, TypeError, AttributeError, OSError, EOFError):
        raise Stop("Filen med de lagrede dataene er skadet eller i ukjent format.") from None
    if not isinstance(old, dict) or old.get("version") != VERSION or not old.get("days"):
        raise Stop("De lagrede dataene har en ukjent versjon. Koden må oppdateres.")
    return old


def run(new_file: Path, old_file: Path | None) -> None:
    passphrase = get_passphrase()
    old = read_old(old_file, passphrase) if old_file else None
    now = datetime.now(OSLO)
    today = now.date()
    if old:
        start = min(date.fromisoformat(max(old["days"])), today) - timedelta(days=REFETCH_DAYS - 1)
        vis("Fant lagrede data. Henter nye og endrede dager.")
    else:
        start = today - timedelta(days=FIRST_FETCH_DAYS - 1)
        vis("Fant ingen lagrede data. Henter de siste seks månedene.")

    with GarminPersonalApiClient(get_token()) as api:
        days = fetch_days(api, start, today, first=not old)
        activities = fetch_activities(api, start, today, first=not old)
        zones = clean(rows_from("pulssoner", call("pulssoner", api.get_heart_rate_zones)))
        report("pulssoner", bool(zones), not old)
        data = merge(old, days, activities, zones, now)
        data["activityDetails"] = fetch_details(
            api, data["activities"], (old or {}).get("activityDetails", {}), start)

    box = encrypt(data, passphrase)
    if decrypt(box, passphrase) != data:
        raise Stop("Kontrollen av den krypterte filen feilet.")
    new_file.write_text(json.dumps(box), encoding="utf-8")
    vis("Ferdig. Dataene er kryptert og kontrollert.")


def main(args: list[str]) -> int:
    logging.disable(logging.CRITICAL)
    with open(os.devnull, "w") as nowhere:
        before = sys.stdout, sys.stderr
        sys.stdout = sys.stderr = nowhere
        try:
            run(Path(args[0]), Path(args[1]) if len(args) > 1 else None)
            return 0
        except Stop as stop:
            message = str(stop)
        except Exception as error:  # vis aldri feilteksten, den kan inneholde helsedata
            trace = error.__traceback__
            while trace.tb_next:
                trace = trace.tb_next
            message = (f"Uventet feil ({type(error).__name__}, linje {trace.tb_lineno}). "
                       "Detaljer er skjult fordi loggen er offentlig.")
        finally:
            sys.stdout, sys.stderr = before
    vis(f"::error title=Hentingen feilet::{message} Ingenting er lagret, og eventuelle gamle "
        "data er urørt.")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
