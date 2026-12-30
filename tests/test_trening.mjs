// Tester beregningene bak siden «Trening» med oppdiktede data. Kjør: node --test tests/test_trening.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { demoData } from "../docs/demo.js";
import { groupOf, mondayOf, sessionDetail, sessions, weekNumber, weeklyCounts } from "../docs/trening.js";

const NOW = new Date("2026-12-30T10:00:00+01:00"); // en onsdag
const session = (id, start, typeKey, extra = {}) => ({ activityId: id, startTimeLocal: `${start} 18:00:00`,
  activityType: { typeKey }, duration: 3600, ...extra });
const data = (activities, activityDetails, firstDay = "2026-07-01") => ({
  fetchedAt: NOW.toISOString(), days: { [firstDay]: {} }, activities, activityDetails });

test("idretter havner i riktig gruppe", () => {
  const keys = { strength_training: "styrke", paddelball: "padel", bouldering: "klatring", road_biking: "sykling",
    trail_running: "løping", walking: "annet", yoga: "annet", noe_nytt: "annet" };
  for (const [key, group] of Object.entries(keys)) assert.equal(groupOf(key), group, key);
  assert.equal(groupOf(undefined), "annet");
});

test("ukene følger kalenderen, også rundt nyttår", () => {
  assert.equal(mondayOf("2026-12-30"), "2026-12-28");
  assert.equal(mondayOf("2027-01-03"), "2026-12-28"); // søndag
  assert.equal(weekNumber("2026-12-28"), 53);
  assert.equal(weekNumber("2027-01-04"), 1);
  assert.equal(weekNumber("2025-12-29"), 1);
});

test("teller økter per uke og skjuler idretter uten økter i perioden", () => {
  const { weeks, sports, average, whole } = weeklyCounts(data([
    session(1, "2026-12-28", "road_biking"), session(2, "2026-12-29", "road_biking"),
    session(3, "2026-12-27", "strength_training"), session(4, "2026-11-09", "strength_training"),
    session(5, "2026-11-08", "running")])); // dagen før perioden starter
  assert.equal(weeks.length, 8);
  assert.equal(weeks[0].start, "2026-11-09");
  assert.deepEqual(sports, [
    { group: "styrke", perWeek: [1, 0, 0, 0, 0, 0, 1, 0], total: 2 },
    { group: "sykling", perWeek: [0, 0, 0, 0, 0, 0, 0, 2], total: 2 }]);
  assert.equal(weeks.at(-1).total, 2);
  assert.equal(whole, 7);
  assert.equal(average, 2 / 7); // uka som pågår, er ikke med
});

test("uker før de lagrede dataene er ukjente og teller ikke i snittet", () => {
  const { weeks, sports, whole } = weeklyCounts(data([], {}, "2026-12-16"));
  assert.deepEqual(weeks.map((w) => w.known), [...Array(6).fill(false), true, true]);
  assert.equal(whole, 1);
  assert.deepEqual(sports, []);
});

test("øktdetaljer: vurdering, soner og sett", () => {
  const { rpe, feel, pulseZones, sets, missing } = sessionDetail(data(
    [session(7, "2026-12-28", "strength_training", { averageHR: 110, activityTrainingLoad: 20,
      hrTimeInZone_1: 600, hrTimeInZone_2: 200 })],
    { 7: { file: "ok", summary: { directWorkoutRpe: 70, directWorkoutFeel: 0 }, hrZoneHighBoundary: [97, 116, 135, 154, 173, 193],
      curve: { step: 10, heartRate: [100] }, sets: [
        { set_type: "active", duration: 40, repetitions: 8, category: ["unknown", "squat"] },
        { set_type: "rest", duration: 90 }, { set_type: "active", duration: 30, repetitions: 0 }] } }), "7");
  assert.equal(rpe, 7);
  assert.equal(feel, 0);
  assert.deepEqual([pulseZones[0].from, pulseZones[0].to, pulseZones[0].share], [97, 115, 0.75]);
  assert.deepEqual([pulseZones[4].from, pulseZones[4].to], [173, null]);
  assert.deepEqual(sets[0], { seconds: 40, rest: 90, reps: 8, weight: null, exercise: "squat" });
  assert.equal(sets[1].reps, null);
  assert.deepEqual(missing, ["Settene mangler vekt."]);
});

test("sier fra når noe viktig mangler", () => {
  const texts = (typeKey, extra, detail) => sessionDetail(data([session(1, "2026-12-28", typeKey, extra)],
    detail && { 1: detail }), "1").missing.join(" ");
  assert.match(texts("road_biking", {}), /ikke hentet ennå.*Puls er ikke.*belastning.*Distanse mangler.*Watt mangler/);
  assert.match(texts("walking", {}, { file: "mangler", summary: {} }), /ingen øktfil/);
  assert.match(texts("walking", {}, { file: "uleselig", summary: {} }), /kunne ikke leses/);
  assert.match(texts("bouldering", { averageHR: 100 }, { file: "ok", summary: {} }),
    /pulssoner mangler.*Pulskurven mangler.*Enkeltklatringer/);
});

test("ukjent økt gir null, og hver demoøkt kan åpnes", () => {
  const demo = demoData("normal", NOW);
  assert.equal(sessionDetail(demo, "finnes-ikke"), null);
  const all = sessions(demo);
  assert.ok(all.length > 60);
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  for (const s of all) assert.ok(sessionDetail(demo, s.id).pulseZones);
  assert.ok(all.every((s, i) => i === 0 || s.start <= all[i - 1].start));
});
