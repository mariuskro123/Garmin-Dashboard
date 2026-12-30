// Midlertidig: sjekker at siden finner feltene i de ekte dataene. Skriver bare ja eller nei.
import { execSync } from "node:child_process";
import { analyse, sportOf } from "../docs/beregn.js";
import { importPassphrase, lasOpp } from "../docs/las_opp.js";
const phrase = process.env.DASHBOARD_PASSPHRASE; delete process.env.DASHBOARD_PASSPHRASE;
const say = (name, ok) => console.log(`${name}: ${ok ? "ja" : "nei"}`);
try {
  const box = JSON.parse(execSync("git show FETCH_HEAD:garmin.json", { maxBuffer: 1e8 }));
  const data = await lasOpp(box, await importPassphrase(phrase));
  const days = Object.values(data.days), acts = data.activities;
  const many = (f) => days.filter((d) => typeof f(d) === "number").length >= 14;
  say("Søvnlengde finnes", many((d) => d.sleep?.sleepTimeSeconds));
  say("Søvnlengde er i sekunder", days.some((d) => d.sleep?.sleepTimeSeconds > 10000));
  say("Søvnscore finnes", many((d) => d.sleep?.sleepScores?.overall?.value));
  say("HRV finnes", many((d) => d.hrv?.lastNightAvg));
  say("Hvilepuls finnes", many((d) => d.restingHeartRate));
  say("Body Battery maks finnes", many((d) => d.summary?.bodyBattery?.maxValue));
  say("Starttid har ventet format", acts.every((a) => /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d/.test(a.startTimeLocal)));
  say("Varighet er tall", acts.every((a) => typeof a.duration === "number"));
  say("Varighet er i sekunder", acts.filter((a) => a.duration >= 600).length > acts.length / 2);
  for (const s of ["styrke", "klatring", "padel", "sykling"]) say(`Gjenkjenner ${s}`, acts.some((a) => sportOf(a.activityType?.typeKey) === s));
  say("Andre idretter finnes", acts.some((a) => !sportOf(a.activityType?.typeKey)));
  say("Pulssone CYCLING eller DEFAULT", data.heartRateZones.some((z) => ["CYCLING", "DEFAULT"].includes(z.sport) && typeof z.zone3Floor === "number"));
  const named = acts.filter((a) => /padel/i.test(a.activityName ?? ""));
  say("Økt med padel i navnet", named.length);
  const types = new Set(named.map((a) => String(a.activityType?.typeKey)));
  say("Padel har bare én type", types.size === 1);
  for (const k of ["paddel", "paddle", "ball", "sport", "game", "court", "indoor", "fitness"]) say(`Padel-typen inneholder ${k}`, [...types].some((t) => t.includes(k)));
  say("Alle økter av padel-typen har padel i navnet", acts.filter((a) => types.has(String(a.activityType?.typeKey))).every((a) => named.includes(a)));
  say("Andre enn padel, gåing og løping", acts.some((a) => { const t = String(a.activityType?.typeKey); return !sportOf(t) && !types.has(t) && !/walking|running|hiking/.test(t); }));
  for (const h of [0, 24, 72]) analyse(data, new Date(Date.parse(data.fetchedAt) + h * 3.6e6));
  say("Beregningene kjører uten feil", true);
} catch (e) { console.log(`Feilet (${e?.name})`); process.exit(1); }
