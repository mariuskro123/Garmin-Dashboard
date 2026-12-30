"""Tester henting, kryptering og lagring mot en falsk Garmin-server med oppdiktede data.

Kjør: python -m unittest discover tests
"""

import base64
import copy
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from garmin_fit_sdk import Encoder, Profile

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import fit_fil  # noqa: E402
import garmin_test  # noqa: E402
import hent_data  # noqa: E402
import kryptering  # noqa: E402

KEY = "HEMMELIG-NOKKEL-123"
PHRASE = "lampe fjord sykkel blåbær trapp måke vindu"
LEAK = "PRIVAT"
NUMBER = 98765
PAYLOAD = base64.urlsafe_b64encode(json.dumps({"exp": 4102444800}).encode()).decode()
TOKEN = f"hode.{PAYLOAD}.signatur"
TODAY = date(2026, 12, 30)
LIMITS = {"sleep": 31, "stress": 28, "bodyBattery": 31}


def iso(back: int) -> str:
    return (TODAY - timedelta(days=back)).isoformat()


def activity(number: int, back: int, **extra) -> dict:
    return {"activityId": number, "startTimeLocal": f"{iso(back)} 10:00:00", "activityName": LEAK,
            "activityTrainingLoad": 98765.4, "hrTimeInZone_1": 98765.4, "ownerFullName": "NAVN",
            "startLatitude": 59.9, **extra}


def fit_zip(seconds=120, pause=()) -> bytes:
    """En liten øktfil med ett punkt i sekundet, også med posisjon."""
    encoder, begin = Encoder(), datetime(2026, 12, 1, 10, tzinfo=timezone.utc)
    num = Profile["mesg_num"]
    encoder.write_mesg({"mesg_num": num["FILE_ID"], "type": "activity", "time_created": begin})
    for n in range(seconds):
        if n not in pause:
            encoder.write_mesg({"mesg_num": num["RECORD"], "timestamp": begin + timedelta(seconds=n),
                                "heart_rate": 100 + n // 10, "position_lat": 599000000,
                                "position_long": 107000000, "enhanced_speed": 8.26})
    for kind, extra in (("active", {"repetitions": 8, "weight": 60.0}), ("rest", {})):
        encoder.write_mesg({"mesg_num": num["SET"], "timestamp": begin, "set_type": kind,
                            "duration": 30.0, **extra})
    encoder.write_mesg({"mesg_num": num["LAP"], "timestamp": begin, "total_timer_time": 120.0,
                        "avg_heart_rate": 105, "start_position_lat": 599000000})
    for kind in ("climb_active", "run_active"):
        encoder.write_mesg({"mesg_num": num["SPLIT"], "timestamp": begin, "split_type": kind,
                            "total_timer_time": 60.0})
    encoder.write_mesg({"mesg_num": num["TIME_IN_ZONE"], "timestamp": begin,
                        "reference_mesg": "session", "hr_zone_high_boundary": [98, 117, 137]})
    file = io.BytesIO()
    with zipfile.ZipFile(file, "w") as archive:
        archive.writestr("1_ACTIVITY.fit", bytes(encoder.close()))
    return file.getvalue()


FIT = fit_zip()


class FakeGarmin(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if status != 204:
            self.wfile.write(data)

    def do_POST(self):
        self.config["logins"] = self.config.get("logins", 0) + 1
        waiting = self.config.get("token_errors")
        self.reply(waiting.pop(0) if waiting else self.config.get("token_status", 200),
                   {"access_token": TOKEN, "token_type": "Bearer", "expires_in": 86400})

    def do_GET(self):
        config, url = self.config, urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        path = url.path
        config["paths"].append(self.path)
        broken = config.get("broken", {})
        for part, answers in broken.items():
            if part in path and answers:
                return self.reply(*answers.pop(0))
        if "heartRateZones" in path:
            return self.reply(200, [{"sport": "DEFAULT", "zone1Floor": NUMBER}])
        if "search/activities" in path:
            rows = [a for a in config["activities"]
                    if query["startDate"] <= a["startTimeLocal"][:10] <= query["endDate"]]
            offset = int(query["start"])
            return self.reply(200, rows[offset:offset + int(query["limit"])])
        if "activity-service" in path or "download-service" in path:
            if path.rstrip("/").split("/")[-1] == "7" and config.get("manual"):
                return self.reply(404, LEAK.encode())
            if "download" in path:
                return self.reply(200, config.get("file", FIT))
            return self.reply(200, {"activityName": LEAK, "summaryDTO": {
                "directWorkoutRpe": config.get("value", NUMBER), "startLatitude": 59.9,
                "otherLongitude": 59.9, "minHR": None}})
        start, end = ((query["startDate"], query["endDate"]) if "startDate" in query
                      else path.split("/")[-2:])
        kind = next(k for part, k in {
            "Sleep": "sleep", "hrv": "hrv", "dailysummaries": "summary",
            "bodyBattery": "bodyBattery", "stress": "stress", "maxmet": "vo2Max"}.items()
            if part in path)
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        count = (last - first).days + 1
        if count > LIMITS.get(kind, 366):
            return self.reply(400, LEAK.encode())
        dates = [(first + timedelta(days=n)).isoformat() for n in range(count)]
        self.reply(200, self.rows(kind, [d for d in dates if d not in config["missing"]]))

    def rows(self, kind, dates):
        value = self.config.get("value", NUMBER)
        if kind == "sleep":
            return [{"calendarDate": d, "sleepTimeSeconds": value, "userProfilePK": 1,
                     "sleepScoreFeedback": LEAK} for d in dates]
        if kind == "hrv":
            return {"hrvSummaries": [{"calendarDate": d, "lastNightAvg": value} for d in dates]}
        if kind == "summary":
            return {"data": [{"calendarDate": d, "heartRate": {"restingValue": value},
                              "hydration": {}} for d in dates]}
        if kind == "bodyBattery":
            return [{"date": d, "charged": value, "drained": 0} for d in dates]
        if kind == "stress":  # Garmin kan sende en rad uten måling
            return [{"calendarDate": d, "values": {
                "overallStressLevel": -1 if d == iso(3) else value}} for d in dates]
        return [{"generic": {"calendarDate": d, "vo2MaxValue": value}, "cycling": None}
                for d in dates[:1]] + [{"generic": None, "cycling": None}]


class FetchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.new = self.folder / "ny.json"
        self.config = {"paths": [], "missing": {iso(2)},
                       "activities": [activity(n, n) for n in range(1, 151)]}
        patch = mock.patch.object(kryptering, "ROUNDS", 1000)  # raskere tester
        patch.start()
        self.addCleanup(patch.stop)

    def run_script(self, *args, key=KEY, phrase=PHRASE, today=TODAY, **config):
        self.config.update(config)
        self.config["paths"].clear()
        handler = type("Handler", (FakeGarmin,), {"config": self.config})
        server = HTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        out, noise = io.StringIO(), io.StringIO()
        env = {"GARMIN_PERSONAL_API_BASE_URL": f"http://127.0.0.1:{server.server_port}",
               "NO_PROXY": "127.0.0.1", "HOME": str(self.folder),
               "GARMIN_PERSONAL_API_KEY": key, "DASHBOARD_PASSPHRASE": phrase}
        clock = mock.Mock(wraps=datetime)
        clock.now.return_value = datetime(today.year, today.month, today.day, 8,
                                          tzinfo=ZoneInfo("Europe/Oslo"))
        with (mock.patch.dict(os.environ, env, clear=True),
              mock.patch.object(hent_data, "PAUSE_SECONDS", 0),
              mock.patch.object(garmin_test, "PAUSE_SECONDS", 0),
              mock.patch.object(hent_data, "datetime", clock),
              mock.patch.object(garmin_test, "_out", out),
              mock.patch.object(garmin_test, "_secrets", []),
              mock.patch.object(sys, "stdout", noise), mock.patch.object(sys, "stderr", noise)):
            code = hent_data.main([str(self.new), *map(str, args)])
        server.shutdown()
        server.server_close()
        text = out.getvalue()
        self.assertEqual(noise.getvalue(), "")
        for secret in (KEY, TOKEN, PAYLOAD, PHRASE, "lampe", LEAK, "NAVN", "98765", "2026-", "59.9"):
            self.assertNotIn(secret, text)
        return code, text

    def fetch(self, *args, **options):
        code, text = self.run_script(*args, **options)
        self.assertEqual(code, 0, text)
        return kryptering.decrypt(json.loads(self.new.read_text()), PHRASE)

    def old_file(self) -> Path:
        self.fetch()
        return Path(shutil.move(self.new, self.folder / "gammel.json"))

    def assert_fails(self, message, *args, **options):
        self.new.unlink(missing_ok=True)
        code, text = self.run_script(*args, **options)
        self.assertEqual(code, 1, text)
        self.assertIn(message, text)
        self.assertIn("gamle data er urørt", text)
        self.assertFalse(self.new.exists(), "skrev en fil selv om hentingen feilet")

    def test_first_fetch(self):
        data = self.fetch()
        self.assertEqual(len(data["days"]), 184)
        self.assertEqual(max(data["days"]), TODAY.isoformat())
        self.assertEqual(data["days"][iso(100)]["sleep"]["sleepTimeSeconds"], NUMBER)
        self.assertEqual(data["days"][iso(100)]["restingHeartRate"], NUMBER)
        self.assertEqual(len(data["activities"]), 150)  # to sider
        self.assertTrue(data["heartRateZones"])
        text = json.dumps(data)
        for removed in ("NAVN", "59.9", "userProfilePK", "hydration"):
            self.assertNotIn(removed, text)

    def test_missing_days_are_null(self):
        days = self.fetch()["days"]
        self.assertEqual(days[iso(2)], dict.fromkeys(hent_data.DAY_FIELDS))
        self.assertIsNone(days[iso(3)]["stress"])
        self.assertIsNotNone(days[iso(3)]["sleep"])

    def test_update_only_recent_days(self):
        old = self.old_file()
        tomorrow = TODAY + timedelta(days=1)
        activities = [a for a in self.config["activities"] if a["activityId"] not in (5, 100)]
        data = self.fetch(old, today=tomorrow, value=111, missing={iso(4)}, activities=activities)
        self.assertEqual(len(data["days"]), 185)
        self.assertEqual(data["days"][tomorrow.isoformat()]["restingHeartRate"], 111)
        self.assertEqual(data["days"][iso(2)]["restingHeartRate"], 111)  # manglet i går
        self.assertEqual(data["days"][iso(4)]["restingHeartRate"], NUMBER)  # tomt svar sletter ikke
        self.assertEqual(data["days"][iso(13)]["restingHeartRate"], 111)
        self.assertEqual(data["days"][iso(14)]["restingHeartRate"], NUMBER)
        ids = {a["activityId"] for a in data["activities"]}
        self.assertNotIn(5, ids)  # slettet hos Garmin i perioden
        self.assertIn(100, ids)  # utenfor perioden, beholdes
        # 8 kall for dager og økter. 12 økter i perioden, og filene deres er alt lagret.
        self.assertEqual(len(self.config["paths"]), 8 + 12)
        self.assertNotIn("5", data["activityDetails"])
        self.assertEqual(data["activityDetails"]["6"]["summary"]["directWorkoutRpe"], 111)
        self.assertEqual(data["activityDetails"]["14"]["summary"]["directWorkoutRpe"], NUMBER)
        self.assertIn("curve", data["activityDetails"]["6"])

    def test_activity_details(self):
        data = self.fetch(manual=True)
        self.assertEqual(len(data["activityDetails"]), 150)
        self.assertEqual(data["activityDetails"]["7"], {"file": "mangler"})
        detail = data["activityDetails"]["8"]
        self.assertEqual(detail["summary"], {"directWorkoutRpe": NUMBER})
        self.assertEqual(detail["file"], "ok")
        self.assertEqual(detail["curve"], {"step": 10, "heartRate": list(range(100, 112)),
                                           "speed": [8.3] * 12})
        self.assertEqual(detail["sets"], [
            {"set_type": "active", "duration": 30.0, "repetitions": 8, "weight": 60.0},
            {"set_type": "rest", "duration": 30.0}])
        self.assertEqual(detail["laps"], [{"total_timer_time": 120.0, "avg_heart_rate": 105}])
        self.assertEqual([c["split_type"] for c in detail["climbs"]], ["climb_active"])
        self.assertEqual(detail["hrZoneHighBoundary"], [98, 117, 137])
        self.assertNotRegex(json.dumps(data), "position|atitude|ongitude")

    def test_old_file_without_details_is_filled(self):
        old = self.old_file()
        content = kryptering.decrypt(json.loads(old.read_text()), PHRASE)
        del content["activityDetails"]
        old.write_text(json.dumps(kryptering.encrypt(content, PHRASE)))
        self.assertEqual(len(self.fetch(old)["activityDetails"]), 150)

    def test_failed_details_do_not_stop_the_rest(self):
        broken = {"download": [(200, FIT)] * 3 + [(500, LEAK.encode())] * 3}
        code, text = self.run_script(broken=broken)
        self.assertEqual(code, 0, text)
        self.assertIn("::warning", text)
        old = Path(shutil.move(self.new, self.folder / "gammel.json"))
        data = kryptering.decrypt(json.loads(old.read_text()), PHRASE)
        self.assertEqual(len(data["days"]), 184)
        self.assertEqual(len(data["activityDetails"]), 3)
        self.assertEqual(len(self.fetch(old)["activityDetails"]), 150)  # resten kommer neste gang

    def test_unreadable_file(self):
        for file in (b"tull", FIT[:-40]):
            detail = self.fetch(file=file)["activityDetails"]["8"]
            self.assertEqual(detail["file"], "uleselig")
            self.assertIn("summary", detail)

    def test_long_session_and_pause(self):
        curve = fit_fil.read_fit(fit_zip(12_000, range(100, 200)))["curve"]
        self.assertEqual(curve["step"], 20)
        self.assertLessEqual(len(curve["heartRate"]), fit_fil.MAX_POINTS + 1)
        self.assertEqual(curve["heartRate"][5:10], [None] * 5)

    def test_update_after_long_break(self):
        old = self.old_file()
        data = self.fetch(old, today=TODAY + timedelta(days=70))
        self.assertEqual(len(data["days"]), 184 + 70)

    def test_garmin_errors_store_nothing(self):
        old = self.old_file()
        before = old.read_bytes()
        for path in ("Sleep", "hrv", "stress", "activities", "heartRateZones"):
            self.assert_fails("HTTP 500", old, broken={path: [(500, LEAK.encode())] * 3})
        self.assert_fails("HTTP 401", old, broken={"hrv": [(401, LEAK.encode())]})
        self.assertEqual(old.read_bytes(), before)

    def test_unexpected_format(self):
        self.assert_fails("ukjent format for HRV", broken={"hrv": [(200, {LEAK: 1})]})
        self.assert_fails("Fant ikke datoen", broken={"Sleep": [(200, [{"sleepTimeSeconds": 5}])]})
        self.assert_fails("feiltype", broken={"stress": [(200, LEAK.encode())]})

    def test_temporary_error_and_empty_answer(self):
        self.fetch(broken={"stress": [(429, b""), (503, b"")]})
        data = self.fetch(broken={"hrv": [(204, b"")]})
        self.assertTrue(all(day["hrv"] is None for day in data["days"].values()))

    def test_login_is_retried(self):
        self.fetch(token_errors=[504, 429], logins=0)
        self.assertEqual(self.config["logins"], 3)
        self.assert_fails("HTTP 504", token_errors=[504] * 3, logins=0)
        self.assertEqual(self.config["logins"], 3)
        # En avvist nøkkel blir ikke bedre av å prøve igjen.
        self.assert_fails("utløpt", token_errors=[401], logins=0)
        self.assertEqual(self.config["logins"], 1)

    def test_key_and_passphrase_errors(self):
        self.assert_fails("API-nøkkelen mangler", key="")
        self.assert_fails("utløpt", token_status=401)
        self.config.pop("token_status")
        self.assert_fails("Passordfrasen mangler", phrase=" ")
        self.assert_fails("for kort", phrase="lampe fjord")
        self.assert_fails("for kort", phrase="a" * 40)

    def test_wrong_passphrase_and_damaged_file(self):
        old = self.old_file()
        self.assert_fails("passer ikke", old, phrase="en helt annen frase med mange ord")
        old.write_text(old.read_text()[:50])
        self.assert_fails("skadet", old)

    def test_crash_is_hidden(self):
        with mock.patch.object(hent_data, "merge", side_effect=RuntimeError(LEAK)):
            self.assert_fails("RuntimeError")


class EncryptionTest(unittest.TestCase):
    def test_tampering_is_detected(self):
        box = kryptering.encrypt({"a": 1}, PHRASE)
        self.assertGreaterEqual(box["iterations"], 600_000)
        self.assertNotEqual(box["salt"], kryptering.encrypt({"a": 1}, PHRASE)["salt"])
        broken = copy.deepcopy(box)
        broken["data"] = base64.b64encode(b"x" + base64.b64decode(box["data"])[1:]).decode()
        with self.assertRaises(kryptering.WrongPassphrase):
            kryptering.decrypt(broken, PHRASE)

    @unittest.skipUnless(shutil.which("node"), "krever Node")
    def test_webcrypto_can_unlock(self):
        data = {"tekst": "æøå", "tall": [1, None, 2.5]}
        module = json.dumps((ROOT / "docs/las_opp.js").as_uri())
        code = (f"import {{ importPassphrase, lasOpp }} from {module};"
                "const [box, phrase] = JSON.parse(process.argv[1]);"
                "try { console.log(JSON.stringify(await lasOpp(box, await importPassphrase(phrase)))) }"
                "catch (e) { console.log(e.name) }")

        def unlock(phrase):
            box = kryptering.encrypt(data, PHRASE)
            return subprocess.run(["node", "--input-type=module", "-e", code,
                                   json.dumps([box, phrase])],
                                  capture_output=True, text=True, check=True).stdout.strip()

        self.assertEqual(json.loads(unlock(PHRASE)), data)
        # å skrevet som a + ring, slik noen enheter gjør, og mellomrom til slutt
        self.assertEqual(json.loads(unlock(PHRASE.replace("å", "a\u030a") + " ")), data)
        self.assertEqual(unlock(PHRASE + "x"), "OperationError")


class StorageTest(unittest.TestCase):
    """Kjører lagringsskriptene mot et ekte, lokalt git-repo."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.remote, self.clone = self.folder / "fjern", self.folder / "klone"
        self.git("init", "-q", "--bare", "-b", "main", self.remote)
        self.git("init", "-q", "-b", "main", self.clone)
        self.git("-C", self.clone, "remote", "add", "origin", self.remote.as_uri())
        self.git("-C", self.clone, "-c", "user.name=t", "-c", "user.email=t@example.com",
                 "commit", "-q", "--allow-empty", "-m", "start")
        self.git("-C", self.clone, "push", "-q", "origin", "main")

    def git(self, *args):
        return subprocess.run(["git", *map(str, args)], check=True, capture_output=True,
                              text=True).stdout.strip()

    def script(self, name, *args, **env):
        output = self.folder / "output"
        output.write_text("")
        result = subprocess.run(["bash", str(ROOT / "scripts" / name), *map(str, args)],
                                cwd=self.clone, capture_output=True, text=True,
                                env={**os.environ, "GITHUB_OUTPUT": str(output), **env})
        outputs = dict(line.split("=", 1) for line in output.read_text().splitlines())
        return result.returncode, outputs, result.stdout

    def store(self, text, old=""):
        file = self.folder / "ny.json"
        file.write_text(text)
        return self.script("lagre_data.sh", file, self.remote.as_uri(), GAMMEL_COMMIT=old)[0]

    def test_store_and_read_back(self):
        target = self.folder / "gammel.json"
        self.assertEqual(self.script("finn_lagrede_data.sh", target)[:2], (0, {}))
        self.assertEqual(self.store("en"), 0)
        code, outputs, _ = self.script("finn_lagrede_data.sh", target)
        self.assertEqual((code, target.read_text()), (0, "en"))
        self.assertEqual(self.store("to", outputs["commit"]), 0)
        self.assertEqual(self.git("-C", self.remote, "show", "data:garmin.json"), "to")
        self.assertEqual(self.git("-C", self.remote, "rev-list", "--count", "data"), "1")
        # Noen andre har lagret i mellomtiden: ikke skriv over.
        self.assertEqual(self.store("tre", outputs["commit"]), 1)
        self.assertEqual(self.git("-C", self.remote, "show", "data:garmin.json"), "to")
        # Start på nytt: ingen gammel fil, men commiten er kjent.
        _, outputs, _ = self.script("finn_lagrede_data.sh", target, START_PAA_NYTT="true")
        self.assertEqual(list(outputs), ["commit"])

    def test_unreachable_is_not_empty(self):
        shutil.rmtree(self.remote)
        code, outputs, text = self.script("finn_lagrede_data.sh", self.folder / "x")
        self.assertEqual((code, outputs), (1, {}))
        self.assertIn("::error::", text)


if __name__ == "__main__":
    unittest.main()
