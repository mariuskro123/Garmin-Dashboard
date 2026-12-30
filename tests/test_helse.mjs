// Tester beregningene bak «Søvn» og «Restitusjon» med oppdiktede data. Kjør: node --test tests/test_helse.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, analyse } from "../docs/beregn.js";
import { demoData } from "../docs/demo.js";
import { recoveryPage, sleepDebt, sleepPage } from "../docs/helse.js";

const NOW = new Date("2026-12-30T10:00:00+01:00");
const TODAY = "2026-12-30";
const back = (n) => addDays(TODAY, -n);
const night = (hours, asleep = "23:00", extra = {}) => (day) => ({ sleep: { sleepTimeSeconds: hours * 3600,
  sleepScores: { overall: { value: 80 } }, sleepNeed: { baseline: 480 },
  sleepStartTimestampLocal: Date.parse(`${asleep < "12" ? day : addDays(day, -1)}T${asleep}:00Z`), ...extra } });
const build = (count, make) => ({ fetchedAt: "2026-12-30T07:17:00Z", activities: [], heartRateZones: [],
  days: Object.fromEntries(Array.from({ length: count }, (_, n) => [back(n), make(n)?.(back(n)) ?? {}])) });

test("Restitusjon viser samme tall som «I dag», for alle demoer og perioder", () => {
  for (const kind of ["normal", "sliten", "hoyhrv", "mangler"]) {
    const data = demoData(kind, NOW);
    const { body, battery } = analyse(data, NOW);
    for (const count of [30, 90, 182]) {
      const page = recoveryPage(data, count, NOW);
      assert.deepEqual(page.today.body, body);
      for (const name of ["hrv", "hvilepuls"]) {
        assert.equal(page[name].days.at(-1), TODAY);
        assert.equal(page[name].points.length, count);
        assert.equal(page[name].points.at(-1), body[name].night);
        assert.deepEqual(page[name].band.at(-1), body[name].normal);
        if (body[name].night !== null) assert.equal(page[name].line.at(-1), body[name].value);
      }
      assert.equal(page.battery.points.at(-1), battery);
    }
  }
});

test("et eldre punkt i grafen er det «I dag» ville vist den dagen", () => {
  const data = demoData("normal", NOW);
  const page = recoveryPage(data, 90, NOW);
  const then = analyse(data, new Date(`${back(20)}T09:00:00Z`));
  assert.equal(page.hrv.line.at(-21), then.body.hrv.value);
  assert.deepEqual(page.hvilepuls.band.at(-21), then.body.hvilepuls.normal);
});

test("manglende netter blir null, aldri 0, også i snittlinjen", () => {
  const data = demoData("normal", NOW); // demoen mangler natten for 12 dager siden
  const { duration, score, bedtime } = sleepPage(data, 30, NOW);
  const { hrv, hvilepuls, stress, battery } = recoveryPage(data, 30, NOW);
  for (const chart of [duration, score, bedtime, hrv, hvilepuls, battery, stress]) {
    const i = chart.days.indexOf(back(12));
    assert.equal(chart.points[i], null);
    if (chart.line) assert.equal(chart.line[i], null);
    assert.ok(!chart.points.includes(0));
  }
});

test("snittet krever 4 av 7 netter, og bruker netter fra før perioden", () => {
  const few = sleepPage(build(60, (n) => (n < 3 || n > 6 ? night(7) : null)), 30, NOW).duration;
  assert.equal(few.now, null);
  assert.equal(few.line.at(-1), null);
  const full = sleepPage(build(60, (n) => night(n > 29 ? 5 : 7)), 30, NOW).duration;
  assert.ok(Math.abs(full.line[0] - (6 * 5 + 7) / 7 * 3600) < 1e-6);
  assert.equal(full.now, 7 * 3600);
});

test("leggetid regnes riktig over midnatt", () => {
  const { bedtime } = sleepPage(build(40, (n) => night(7, n % 2 ? "23:50" : "00:10")), 30, NOW);
  assert.deepEqual([...new Set(bedtime.points)].sort(), [710, 730]);
  assert.equal(bedtime.usual, 720);
  assert.equal(bedtime.weekNear, 7);
  assert.equal(bedtime.beforeShare, 1);
  const late = sleepPage(build(40, (n) => night(7, n < 3 ? "02:00" : "23:00")), 30, NOW).bedtime;
  assert.equal(late.weekNear, 4);
});

test("søvngjeld: behov minus søvn, med dupper", () => {
  const data = build(20, (n) => night(n === 2 ? 9 : 7, "23:00", { napTimeSeconds: n === 5 ? 1800 : 0 }));
  const debt = sleepDebt(data.days, TODAY);
  assert.equal(debt.nights, 14);
  assert.equal(debt.debt, (13 * 1 - 1 - 0.5) * 3600);
});

test("søvngjeld: manglende netter teller ikke som null søvn, og for få gir ikke noe tall", () => {
  const some = sleepDebt(build(20, (n) => (n < 4 ? null : night(7))).days, TODAY);
  assert.equal(some.nights, 10);
  assert.equal(some.debt, 10 * 3600);
  assert.equal(sleepDebt(build(20, (n) => (n < 5 ? null : night(7))).days, TODAY).debt, null);
  assert.equal(sleepDebt(build(20, () => night(9)).days, TODAY).debt, 0);
  assert.equal(sleepDebt(build(20, () => night(7, "23:00", { sleepNeed: null })).days, TODAY).debt, null);
});

test("stress tar ikke med dagen som ikke er ferdig", () => {
  const data = demoData("normal", NOW);
  assert.equal(recoveryPage(data, 30, NOW).stress.days.at(-1), back(1));
  // Før ny henting neste morgen er siste hentede dag fortsatt ufullstendig
  assert.equal(recoveryPage(data, 30, new Date("2026-12-31T06:00:00Z")).stress.days.at(-1), back(1));
});

test("søvnfaser: andeler, og null når siste natt mangler", () => {
  const { phases } = sleepPage(demoData("normal", NOW), 30, NOW);
  assert.ok(Math.abs(phases.reduce((sum, p) => sum + p.share, 0) - 1) < 1e-9);
  assert.equal(sleepPage(demoData("mangler", NOW), 30, NOW).phases, null);
});

test("helt tomme data krasjer ikke", () => {
  const data = build(3, () => null);
  assert.equal(sleepPage(data, 182, NOW).bedtime.usual, null);
  assert.equal(recoveryPage(data, 182, NOW).stress.now, null);
});
