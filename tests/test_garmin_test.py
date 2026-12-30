"""Kjører hele testskriptet mot en falsk Garmin-server med oppdiktede data.

Kjør: python -m unittest discover tests
"""

import base64
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import zipfile
from datetime import date
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

from garmin_fit_sdk import Encoder

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import garmin_test  # noqa: E402

KEY = "HEMMELIG-NOKKEL-123"
LEAK = "PRIVAT"  # alle oppdiktede tekstverdier inneholder dette
NUMBER = 98765  # alle oppdiktede tallverdier
PAYLOAD = base64.urlsafe_b64encode(json.dumps({"exp": 4102444800}).encode()).decode()
TOKEN = f"hode.{PAYLOAD}.signatur"
LIMITS = {"sleepSummaries": 31, "stress": 28, "bodyBattery": 31}


def fit_zip() -> bytes:
    encoder = Encoder()
    encoder.on_mesg(0, {"type": "activity", "manufacturer": "development"})
    encoder.on_mesg(225, {"repetitions": 4321, "weight": 77.5, "category": ["bench_press"]})
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(f"{LEAK}.fit", bytes(encoder.close()))
    return buffer.getvalue()


ACTIVITY = {
    "activityId": NUMBER, "activityName": LEAK, "startTimeLocal": "2026-01-02 03:04:05",
    "activityType": {"typeKey": "strength_training"}, "hrTimeInZone_1": 98765.4,
    "activityTrainingLoad": 98765.4, "vO2MaxValue": None,
    "summarizedExerciseSets": [{"category": "BENCH_PRESS", "sets": 4321, "reps": 4321,
                                "maxWeight": 0}],
}


class FakeGarmin(BaseHTTPRequestHandler):
    token_status = 200
    data_status = 200
    broken: str | None = None

    def log_message(self, *args):
        pass

    def reply(self, status, body):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.token_status != 200:
            return self.reply(self.token_status, f"{LEAK} {KEY}".encode())
        self.reply(200, TOKEN.encode())

    def do_GET(self):
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        path = url.path
        if self.data_status != 200 or (self.broken and self.broken in path):
            status = self.data_status if self.data_status != 200 else 500
            return self.reply(status, f"{LEAK} {TOKEN}".encode())
        if path.endswith("/dailySleep"):
            return self.reply(200, {"sleepTimeSeconds": NUMBER, "sleepScores": None,
                                    "deepSleepSeconds": NUMBER, "userNote": LEAK,
                                    "2026-01-02": {"98765": LEAK}})
        if "/hrv/daily/" in path or "/maxmet/" in path or "/stress/daily/" in path:
            start, end = path.split("/")[-2:]
            return self.ranged(start, end, "stress" if "stress" in path else "")
        if "dailySleepSummaries" in path:
            return self.ranged(query["startDate"], query["endDate"], "sleepSummaries")
        if "bodyBattery" in path:
            return self.ranged(query["startDate"], query["endDate"], "bodyBattery")
        if "dailysummaries" in path:
            return self.ranged(query["startDate"], query["endDate"], "")
        if "/hrv/" in path:
            return self.reply(204, b"")
        if "dailyHeartRate" in path:
            return self.reply(200, {"restingHeartRate": NUMBER,
                                    "heartRateValues": [[NUMBER, NUMBER], [NUMBER, None]]})
        if "heartRateZones" in path:
            return self.reply(200, [{"zone1Floor": NUMBER, "sport": LEAK}])
        if "search/activities" in path:
            return self.reply(200, [ACTIVITY])
        if "download-service" in path:
            return self.reply(200, fit_zip())
        if "/activity-service/" in path:
            return self.reply(200, {"activityId": NUMBER, "locationName": LEAK})
        self.reply(404, LEAK.encode())

    def ranged(self, start, end, kind):
        days = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
        if days > LIMITS.get(kind, 9999):
            return self.reply(400, b"{}")
        self.reply(200, [{"calendarDate": start, "values": {"x": NUMBER}, "charged": NUMBER}])


class ScriptTest(unittest.TestCase):
    def run_script(self, key=KEY, **server_settings):
        handler = type("Handler", (FakeGarmin,), server_settings)
        server = HTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        out, real_out, real_err = io.StringIO(), io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as folder:
            summary = Path(folder) / "summary.md"
            env = {"GARMIN_PERSONAL_API_BASE_URL": f"http://127.0.0.1:{server.server_port}",
                   "GITHUB_STEP_SUMMARY": str(summary), "NO_PROXY": "127.0.0.1",
                   "HOME": folder}
            if key is not None:
                env["GARMIN_PERSONAL_API_KEY"] = key
            with (mock.patch.dict(os.environ, env, clear=True),
                  mock.patch.object(garmin_test, "PAUSE_SECONDS", 0),
                  mock.patch.object(garmin_test, "_out", out),
                  mock.patch.object(garmin_test, "_secrets", []),
                  mock.patch.object(sys, "stdout", real_out),
                  mock.patch.object(sys, "stderr", real_err)):
                code = garmin_test.main()
            files = [p.name for p in Path(folder).rglob("*") if p.is_file()]
            text = out.getvalue() + (summary.read_text() if summary.exists() else "")
        server.shutdown()
        server.server_close()
        self.assertEqual(real_out.getvalue() + real_err.getvalue(), "")
        self.assertLessEqual(set(files), {"summary.md"}, "tokenet ble liggende på disk")
        for secret in (KEY, TOKEN, PAYLOAD, LEAK, str(NUMBER), "4321", "77.5", "2026-01-02",
                       "BENCH", "bench_press", "strength_training"):
            self.assertNotIn(secret, text)
        return code, text

    def test_all_works(self):
        code, text = self.run_script()
        self.assertEqual(code, 0, text)
        for line in ("Søvn: data finnes", "Søvnscore: ingen data", "HRV: ingen data",
                     "Hvilepuls: data finnes", "VO2 max per økt: ingen data",
                     "Treningsbelastning per økt: data finnes",
                     "Styrke: vekt (sammendrag): ingen data",
                     "Styrke: repetisjoner per sett (FIT-fil): data finnes",
                     "Styrke: øvelse per sett (FIT-fil): data finnes",
                     "forespørsel, Søvn: 31.", "forespørsel, Stress: 28.",
                     "forespørsel, HRV: minst 366.",
                     "sleepTimeSeconds: heltall", "<skjult nøkkel>.<skjult nøkkel>: tekst"):
            self.assertIn(line, text)

    def test_missing_key(self):
        for key in (None, "", "  "):
            code, text = self.run_script(key=key)
            self.assertEqual(code, 1)
            self.assertIn("API-nøkkelen mangler", text)

    def test_expired_key(self):
        code, text = self.run_script(token_status=401)
        self.assertEqual(code, 1)
        self.assertIn("utløpt", text)

    def test_garmin_down_does_not_blame_key(self):
        code, text = self.run_script(token_status=503)
        self.assertEqual(code, 1)
        self.assertIn("HTTP 503", text)
        self.assertNotIn("utløpt", text)

    def test_invalid_characters_in_key(self):
        for key in (f"{KEY}\nmer", f"{KEY}→"):
            code, text = self.run_script(key=key)
            self.assertEqual(code, 1)
            self.assertIn("ugyldige tegn", text)

    def test_one_endpoint_fails(self):
        code, text = self.run_script(broken="heartRateZones")
        self.assertEqual(code, 1)
        self.assertIn("Pulssoner (oppsett): FEIL (HTTP 500)", text)
        self.assertIn("Stress: data finnes", text)

    def test_rate_limit_and_rejected_token(self):
        code, text = self.run_script(data_status=429)
        self.assertEqual(code, 1)
        self.assertIn("HTTP 429", text)
        code, text = self.run_script(data_status=401)
        self.assertEqual(code, 1)
        self.assertIn("avviste tokenet", text)

    def test_unexpected_crash_is_hidden(self):
        with mock.patch.object(garmin_test, "test_health", side_effect=RuntimeError(LEAK)):
            code, text = self.run_script()
        self.assertEqual(code, 1)
        self.assertIn("RuntimeError", text)


if __name__ == "__main__":
    unittest.main()
