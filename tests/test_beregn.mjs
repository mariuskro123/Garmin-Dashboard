// Tester reglene bak siden «I dag» med oppdiktede data. Kjør: node --test tests/test_beregn.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse, history, sportOf } from "../docs/beregn.js";
import { demoData } from "../docs/demo.js";

const NOW = new Date("2026-12-30T10:00:00+01:00");
const TODAY = "2026-12-30";
const run = (data, now = NOW) => analyse(data, now);
const demo = (kind) => demoData(kind, NOW);
const session = (day, typeKey, load, minutes = 60, time = "18:00:00") => ({
  activityId: Math.random(), activityType: { typeKey }, duration: minutes * 60,
  startTimeLocal: `${day} ${time}`, activityTrainingLoad: load });

// Setter HRV og hvilepuls for de siste 7 nettene. Normalen i demodataene er rundt 62 og 51.
function week(data, hrv, pulse) {
  for (let n = 0; n < 7; n++) {
    const day = new Date(Date.parse(TODAY) - n * 86_400_000).toISOString().slice(0, 10);
    data.days[day].hrv = { lastNightAvg: hrv };
    data.days[day].restingHeartRate = pulse;
  }
  return data;
}

test("normaldag gir hard økt med godt datagrunnlag", () => {
  const { advice, form, load } = run(week(demo("normal"), 62, 51));
  assert.equal(form.state, "normal");
  assert.equal(load, "vanlig");
  assert.equal(advice.kind, "hard");
  assert.equal(advice.sure, "god");
});

test("mye trening og avvik i både HRV og hvilepuls gir høy belastning", () => {
  const { form, load, advice } = run(demo("sliten"));
  assert.equal(form.state, "under");
  assert.equal(load, "hoy");
  assert.equal(advice.kind, "hvile");
});

test("mye trening uten avvik er ikke høy belastning", () => {
  const { load, advice } = run(week(demo("sliten"), 62, 51));
  assert.equal(load, "taales");
  assert.notEqual(advice.kind, "hard");
});

test("avvik uten mye trening peker på noe annet", () => {
  const { load, advice } = run(week(demo("normal"), 50, 56));
  assert.equal(load, "annet");
  assert.equal(advice.kind, "rolig");
  assert.match(advice.reasons.join(" "), /sykdom, alkohol eller stress/);
});

test("lav HRV alene stopper hard økt, men høy hvilepuls alene gjør det ikke", () => {
  const low = run(week(demo("normal"), 50, 51));
  assert.equal(low.form.state, "hrvLav");
  assert.equal(low.advice.kind, "vanlig");
  assert.equal(low.load, "vanlig");
  const pulse = run(week(demo("normal"), 62, 56));
  assert.equal(pulse.form.state, "normal");
  assert.equal(pulse.advice.kind, "hard");
});

test("uvanlig høy HRV er et mulig varsel, litt høy er nøytral", () => {
  const high = run(week(demo("normal"), 80, 51));
  assert.equal(high.form.state, "hrvHoy");
  assert.equal(high.advice.kind, "vanlig");
  assert.match(high.advice.reasons[0], /Forskningen er usikker/);
  const slightly = run(week(demo("normal"), 66, 51));
  assert.equal(slightly.form.state, "litHoy");
  assert.equal(slightly.advice.kind, "hard");
});

test("én svært lav natt stopper hard økt", () => {
  const data = week(demo("normal"), 63, 51);
  data.days[TODAY].hrv.lastNightAvg = 35;
  const { form, advice } = run(data);
  assert.ok(["nattLav", "hrvLav"].includes(form.state));
  assert.notEqual(advice.kind, "hard");
});

test("færre enn 4 av 7 netter gir ingen dagsform", () => {
  const data = demo("normal");
  for (const day of ["2026-12-29", "2026-12-28", "2026-12-27", "2026-12-26"]) data.days[day].hrv = null;
  const { body, form, load, advice } = run(data);
  assert.equal(body.hrv.nights, 3);
  assert.equal(form.state, null);
  assert.equal(load, null);
  assert.equal(advice.sure, "lav");
});

test("siste natt mangler: ingen dagsform, aldri sikker", () => {
  const result = run(demo("mangler"));
  assert.equal(result.state.nightOk, false);
  assert.equal(result.advice.kind, "usikker");
  assert.equal(result.advice.sure, "lav");
  assert.ok(result.advice.doubts.includes("Siste natt mangler."));
});

test("hvilepuls uten registrert søvn brukes ikke", () => {
  const data = demo("normal");
  data.days[TODAY].sleep = null;
  const result = run(data);
  assert.equal(result.body.hvilepuls.night, null);
  assert.equal(result.body.hvilepuls.nights, 6);
  assert.equal(result.battery, null);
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
  assert.equal(result.form.state, null);
  assert.equal(result.train.side, null);
  assert.equal(result.advice.kind, "ingen");
});

test("manglende HRV gir begrenset grunnlag og ikke hard økt", () => {
  const data = demo("normal");
  data.days[TODAY].hrv = null;
  const { advice, form } = run(data);
  assert.notEqual(form.state, null);
  assert.equal(advice.sure, "begrenset");
  assert.notEqual(advice.kind, "hard");
});

test("mye styrke og klatring gir høy trening selv om pulsbelastningen er normal", () => {
  const data = demo("normal");
  data.activities.push(session("2026-12-27", "bouldering", 8, 150), session("2026-12-26", "strength_training", 8, 90));
  const { train, advice } = run(data);
  assert.ok(train.pulse.side <= 0);
  assert.equal(train.muscle.side, 1);
  assert.equal(train.side, 1);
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
  const { train, advice } = run(data);
  assert.equal(train.withoutLoad, 1);
  assert.equal(advice.sure, "begrenset");
});

test("null i dagens sammendrag og tomme lister krasjer ikke", () => {
  const data = demo("normal");
  data.days[TODAY].summary = null;
  data.heartRateZones = [];
  data.activities = [];
  assert.equal(run(data).train.side, null);
  delete data.days[TODAY];
  assert.equal(run(data).state.nightOk, false);
});

test("historikken teller hver dag én gang", () => {
  const result = history(demo("normal"));
  assert.ok(result.dager > 30);
  for (const name of ["belastning", "form", "raad"]) {
    assert.equal(Object.values(result[name]).reduce((a, b) => a + b, 0), result.dager, name);
  }
});

test("idretter gjenkjennes", () => {
  const expected = { strength_training: "styrke", indoor_climbing: "klatring", bouldering: "klatring",
    stair_climbing: null, padel: "padel", paddelball: "padel", road_biking: "sykling", indoor_cycling: "sykling",
    virtual_ride: "sykling", motorcycling: null, running: "løping",
    walking: "gåtur", yoga: null };
  for (const [key, sport] of Object.entries(expected)) assert.equal(sportOf(key), sport, key);
  assert.equal(sportOf(undefined), null);
});
