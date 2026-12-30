// Tester reglene bak siden «I dag» med oppdiktede data. Kjør: node --test tests/test_beregn.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse, normalLevel, sportOf } from "../docs/beregn.js";
import { demoData } from "../docs/demo.js";

const NOW = new Date("2026-12-30T10:00:00+01:00");
const TODAY = "2026-12-30";
const run = (data, now = NOW) => analyse(data, now);
const demo = (kind) => demoData(kind, NOW);
const session = (day, typeKey, load, minutes = 60, time = "18:00:00") => ({
  activityId: Math.random(), activityType: { typeKey }, duration: minutes * 60,
  startTimeLocal: `${day} ${time}`, activityTrainingLoad: load });

test("normaldag gir hard økt med godt datagrunnlag", () => {
  const { advice, form, load } = run(demo("normal"));
  assert.equal(advice.kind, "hard");
  assert.equal(advice.sure, "god");
  assert.ok(form.score >= 50 && form.score <= 100);
  assert.ok(load.ratio > 0.8 && load.ratio < 1.3);
});

test("dårlige tall gir hvile", () => {
  assert.equal(run(demo("sliten")).advice.kind, "hvile");
});

test("siste natt mangler: ingen dagsform, aldri sikker", () => {
  const result = run(demo("mangler"));
  assert.equal(result.form.score, null);
  assert.equal(result.advice.kind, "usikker");
  assert.equal(result.advice.sure, "lav");
  assert.ok(result.advice.doubts.includes("Siste natt mangler."));
});

test("hvilepuls uten registrert søvn brukes ikke", () => {
  const data = demo("normal");
  data.days[TODAY].sleep = null;
  const result = run(data);
  assert.equal(result.measures.hvilepuls.value, null);
  assert.equal(result.form.score, null);
});

test("gårsdagens data merkes, og eldre data gir ingen anbefaling", () => {
  const data = demo("normal");
  const next = run(data, new Date("2026-12-31T07:00:00+01:00"));
  assert.equal(next.state.age, 1);
  assert.equal(next.state.nightOk, false);
  assert.equal(next.advice.sure, "lav");
  const old = run(data, new Date("2027-01-02T07:00:00+01:00"));
  assert.equal(old.advice.kind, "ingen");
});

test("datoen følger norsk tid", () => {
  assert.equal(run(demo("normal"), new Date("2026-12-30T23:30:00Z")).state.today, "2026-12-31");
});

test("kort historikk gir verken dagsform eller normal belastning", () => {
  const data = demo("normal");
  data.days = Object.fromEntries(Object.entries(data.days).slice(-10));
  data.activities = data.activities.slice(-5);
  const result = run(data);
  assert.equal(result.form.score, null);
  assert.equal(result.load.level, null);
  assert.equal(result.advice.kind, "ingen");
});

test("manglende HRV gir begrenset grunnlag og ikke hard økt", () => {
  const data = demo("normal");
  data.days[TODAY].hrv = null;
  const { advice, form } = run(data);
  assert.notEqual(form.score, null);
  assert.equal(advice.sure, "begrenset");
  assert.notEqual(advice.kind, "hard");
});

test("mye styrke og klatring teller selv om pulsbelastningen er normal", () => {
  const data = demo("normal");
  data.activities.push(session("2026-12-27", "bouldering", 8, 150), session("2026-12-26", "strength_training", 8, 90));
  const { load, advice } = run(data);
  assert.ok(load.ratio < 1.3);
  assert.equal(load.moreMuscle, true);
  assert.equal(load.level, 1);
  assert.notEqual(advice.kind, "hard");
});

test("styrke i går: foreslår ikke styrke eller klatring", () => {
  const data = demo("normal");
  data.activities.push(session("2026-12-29", "strength_training", 20));
  const { advice } = run(data);
  assert.match(advice.reasons.join(" "), /Du hadde styrke i går/);
  assert.doesNotMatch(advice.text, /styrke|klatring/i);
});

test("har du trent i dag, er dagens økt gjort", () => {
  const data = demo("normal");
  data.activities.push(session(TODAY, "padel", 90, 60, "06:30:00"));
  assert.equal(run(data).advice.title, "Dagens økt er gjort");
});

test("en gåtur teller ikke som dagens økt, og foreslås ikke som trening", () => {
  const data = demo("normal");
  data.activities.push(session(TODAY, "walking", 5, 30, "07:00:00"));
  const { advice, unknown } = run(data);
  assert.equal(advice.kind, "hard");
  assert.match(advice.text, /Sykkelintervaller/);
  assert.deepEqual(unknown, []);
});

test("økter uten belastningstall gjør rådet usikkert", () => {
  const data = demo("normal");
  data.activities.push(session("2026-12-27", "padel", null));
  const { load, advice } = run(data);
  assert.equal(load.withoutLoad, 1);
  assert.equal(advice.sure, "begrenset");
});

test("null i dagens sammendrag og tomme lister krasjer ikke", () => {
  const data = demo("normal");
  data.days[TODAY].summary = null;
  data.heartRateZones = [];
  data.activities = [];
  assert.equal(run(data).load.level, null);
  delete data.days[TODAY];
  assert.equal(run(data).state.nightOk, false);
});

test("normalnivå tåler enkeltdager med ekstreme tall", () => {
  const values = Array.from({ length: 30 }, (_, n) => 60 + (n % 5));
  const before = normalLevel(values, 2);
  const after = normalLevel([...values, 500], 2);
  assert.ok(Math.abs(before.middle - after.middle) <= 1);
  assert.equal(normalLevel(values.slice(0, 13), 2), null);
});

test("idretter gjenkjennes", () => {
  const expected = { strength_training: "styrke", indoor_climbing: "klatring", bouldering: "klatring",
    stair_climbing: null, padel: "padel", paddelball: "padel", road_biking: "sykling", indoor_cycling: "sykling",
    virtual_ride: "sykling", motorcycling: null, running: "løping",
    walking: "gåtur", yoga: null };
  for (const [key, sport] of Object.entries(expected)) assert.equal(sportOf(key), sport, key);
  assert.equal(sportOf(undefined), null);
});
