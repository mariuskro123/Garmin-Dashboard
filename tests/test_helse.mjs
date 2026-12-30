// Tester beregningene bak «Restitusjon» med oppdiktede data. Kjør: node --test tests/test_helse.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, analyse } from "../docs/beregn.js";
import { demoData } from "../docs/demo.js";
import { recoveryPage } from "../docs/helse.js";

const NOW = new Date("2026-12-30T10:00:00+01:00");
const TODAY = "2026-12-30";
const back = (n) => addDays(TODAY, -n);
const night = (hours) => ({ sleep: { sleepTimeSeconds: hours * 3600, sleepScores: { overall: { value: 80 } } } });
const build = (count, make) => ({ fetchedAt: "2026-12-30T07:17:00Z", activities: [], heartRateZones: [],
  days: Object.fromEntries(Array.from({ length: count }, (_, n) => [back(n), make(n) ?? {}])) });

test("viser samme tall som «I dag», for alle demoer og perioder", () => {
  for (const kind of ["normal", "sliten", "hoyhrv", "mangler"]) {
    const data = demoData(kind, NOW);
    const { body, sleep } = analyse(data, NOW);
    for (const count of [30, 90, 182]) {
      const page = recoveryPage(data, count, NOW);
      assert.deepEqual(page.today.body, body);
      for (const name of ["hrv", "hvilepuls"]) {
        assert.equal(page[name].days.at(-1), TODAY);
        assert.equal(page[name].points.length, count);
        assert.equal(page[name].points.at(-1), body[name].night);
        assert.deepEqual(page[name].band.at(-1), body[name].normal);
        assert.equal(page[name].now, body[name].value);
      }
      assert.equal(page.varighet.points.at(-1), sleep.value);
      assert.deepEqual(page.varighet.band.at(-1), sleep.normal);
      assert.ok(Math.abs(page.varighet.now - sleep.weekAverage) < 1e-6);
      assert.equal(page.score.points.at(-1), sleep.score);
    }
  }
});

test("et eldre punkt i grafen er det «I dag» ville vist den dagen", () => {
  const data = demoData("normal", NOW);
  const page = recoveryPage(data, 90, NOW);
  const then = analyse(data, new Date(`${back(20)}T09:00:00Z`));
  assert.equal(page.hrv.line.at(-21), then.body.hrv.value);
  assert.deepEqual(page.hvilepuls.band.at(-21), then.body.hvilepuls.normal);
  assert.deepEqual(page.varighet.band.at(-21), then.sleep.normal);
});

test("manglende netter blir null, aldri 0, også i snittlinjen", () => {
  const page = recoveryPage(demoData("normal", NOW), 30, NOW); // demoen mangler natten for 12 dager siden
  for (const name of ["hrv", "hvilepuls", "varighet", "score"]) {
    const i = page[name].days.indexOf(back(12));
    assert.equal(page[name].points[i], null);
    assert.equal(page[name].line[i], null);
    assert.ok(!page[name].points.includes(0));
  }
});

test("snittet krever 4 av 7 netter, og bruker netter fra før perioden", () => {
  const few = recoveryPage(build(60, (n) => (n < 3 || n > 6 ? night(7) : null)), 30, NOW).varighet;
  assert.equal(few.now, null);
  assert.equal(few.line.at(-1), null);
  const full = recoveryPage(build(60, (n) => night(n > 29 ? 5 : 7)), 30, NOW).varighet;
  assert.ok(Math.abs(full.line[0] - (6 * 5 + 7) / 7 * 3600) < 1e-6);
  assert.equal(full.now, 7 * 3600);
  assert.equal(full.before, 7 * 3600);
});

test("søvnfaser: siste natt og det som er vanlig, og null når natten mangler", () => {
  const data = demoData("normal", NOW);
  const { phases } = recoveryPage(data, 30, NOW);
  assert.deepEqual(phases.map((p) => p.name), ["Dyp", "REM", "Lett", "Våken"]);
  assert.equal(phases.slice(0, 3).reduce((sum, p) => sum + p.seconds, 0), data.days[TODAY].sleep.sleepTimeSeconds);
  assert.ok(phases.every((p) => p.usual > 0));
  assert.equal(recoveryPage(demoData("mangler", NOW), 30, NOW).phases, null);
});

test("helt tomme data krasjer ikke", () => {
  const page = recoveryPage(build(3, () => null), 182, NOW);
  assert.equal(page.hrv.now, null);
  assert.equal(page.varighet.before, null);
  assert.equal(page.phases, null);
});
