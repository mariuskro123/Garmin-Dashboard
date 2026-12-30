"""Leser en øktfil (FIT) i minnet og plukker ut det dashboardet trenger.

Bare feltene i listene under tas med. Posisjon er ikke blant dem, så GPS blir aldri lagret.
"""

from __future__ import annotations

import io
import zipfile

from garmin_fit_sdk import Decoder, Stream

LAP_FIELDS = (
    "total_timer_time", "total_distance", "avg_heart_rate", "max_heart_rate",
    "enhanced_avg_speed", "avg_power", "total_ascent", "avg_running_cadence", "intensity",
)
SET_FIELDS = ("set_type", "duration", "repetitions", "weight", "category")
SPLIT_FIELDS = (  # klatringer
    "split_type", "total_timer_time", "avg_heart_rate", "max_heart_rate", "total_ascent",
    "num_falls", "climb_send",
)
# (felt i filen, navn hos oss, antall desimaler)
CURVES = (
    ("heart_rate", "heartRate", 0),  # slag per minutt
    ("enhanced_speed", "speed", 1),  # meter per sekund
    ("enhanced_altitude", "altitude", 0),  # meter
    ("power", "power", 0),  # watt
)
MIN_STEP = 10  # sekunder mellom punktene
MAX_POINTS = 600  # lange økter får lengre avstand mellom punktene


def read_fit(content: bytes) -> dict:
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            names = [n for n in archive.namelist() if n.lower().endswith(".fit")]
            if not names:
                return {"file": "mangler"}
            stream = Stream.from_byte_array(bytearray(archive.read(names[0])))
        messages, errors = Decoder(stream).read()
        if errors:
            return {"file": "uleselig"}
        return {"file": "ok", **extract(messages)}
    except Exception:  # FIT-leseren kan gi mange slags feil, og én dårlig fil skal ikke stoppe alt
        return {"file": "uleselig"}


def pick(rows: list[dict], fields: tuple) -> list[dict]:
    return [{k: row[k] for k in fields if row.get(k) is not None} for row in rows]


def extract(messages: dict) -> dict:
    splits = [s for s in messages.get("split_mesgs", [])
              if str(s.get("split_type")).startswith("climb")]
    found = {
        "laps": pick(messages.get("lap_mesgs", []), LAP_FIELDS),
        "sets": pick(messages.get("set_mesgs", []), SET_FIELDS),
        "climbs": pick(splits, SPLIT_FIELDS),
        "hrZoneHighBoundary": zone_limits(messages),
        "curve": curve(messages.get("record_mesgs", [])),
    }
    return {k: v for k, v in found.items() if v}


def zone_limits(messages: dict) -> list | None:
    """Øverste puls i hver sone slik sonene var da økten ble gjort. Første tall er «under sone 1»."""
    for row in messages.get("time_in_zone_mesgs", []):
        if row.get("reference_mesg") == "session":
            return row.get("hr_zone_high_boundary")
    return None


def curve(records: list[dict]) -> dict | None:
    """Snitt for hvert tidsrom. null betyr at det ikke ble målt noe, for eksempel i en pause."""
    records = [r for r in records if r.get("timestamp")]
    if not records:
        return None
    start = records[0]["timestamp"]
    seconds = (records[-1]["timestamp"] - start).total_seconds()
    step = max(MIN_STEP, -(-int(seconds) // MAX_POINTS))
    count = int(seconds // step) + 1
    result = {"step": step}
    for field, name, digits in CURVES:
        sums, counts = [0.0] * count, [0] * count
        for record in records:
            value = record.get(field)
            at = int((record["timestamp"] - start).total_seconds() // step)
            if isinstance(value, (int, float)) and 0 <= at < count:
                sums[at] += value
                counts[at] += 1
        if any(counts):
            result[name] = [(round(s / n, digits) if digits else round(s / n)) if n else None
                            for s, n in zip(sums, counts)]
    return result if len(result) > 1 else None
