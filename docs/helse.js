// Beregninger bak «Søvn» og «Restitusjon». Ingen visning her, så de kan testes for seg.
// HRV, hvilepuls og siste natts søvn regnes av beregn.js, så «I dag» og disse sidene alltid er enige.
import { addDays, analyse, mean, osloText, quantile, signal } from "./beregn.js";

export const PERIODER = [[30, "30 dager"], [90, "90 dager"], [182, "6 måneder"]];
export const UKE = 7;
const MINST_UKE = 4; // av de 7 siste nettene, som på «I dag»
const MINST_FOR = 7; // netter tidligere i perioden, for å ha noe å sammenligne med
export const LEGGETID_SLINGRING = 30; // minutter. Vårt valg
export const GJELD = { netter: 14, minst: 10 }; // vårt valg

const DAY = 86_400_000;
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const orNull = (value) => (isNumber(value) ? value : null);
const known = (values) => values.filter((v) => v !== null);
const median = (values) => quantile([...values].sort((a, b) => a - b), 0.5);

// --- Verdien for ett døgn. null betyr at den mangler ---

const LES = {
  varighet: (d) => orNull(d?.sleep?.sleepTimeSeconds),
  score: (d) => orNull(d?.sleep?.sleepScores?.overall?.value),
  // Minutter etter kl. 12 dagen før du våkner, så 23.30 og 00.30 havner ved siden av hverandre.
  // Garmin lagrer lokal tid som om den var UTC.
  leggetid: (d, day) => (isNumber(d?.sleep?.sleepStartTimestampLocal)
    ? (d.sleep.sleepStartTimestampLocal - (Date.parse(day) - DAY / 2)) / 60_000 : null),
  stress: (d) => orNull(d?.stress?.overallStressLevel),
  // Samme tall og samme krav om registrert søvn som på «I dag»
  battery: (d) => (LES.varighet(d) === null ? null : orNull(d?.summary?.bodyBattery?.maxValue)),
};

export const dayList = (last, count) => Array.from({ length: count }, (_, n) => addDays(last, n - count + 1));

// Snittet av 7 døgn. Vises bare for døgn med måling, så hull i dataene også blir hull i linjen.
function weekMean(values, i) {
  if (values[i] === null) return null;
  const week = known(values.slice(Math.max(0, i - UKE + 1), i + 1));
  return week.length >= MINST_UKE ? mean(week) : null;
}

// De siste 7 døgnene mot resten av perioden
function compare(values) {
  const week = known(values.slice(-UKE));
  const before = known(values.slice(0, -UKE));
  return { now: week.length >= MINST_UKE ? mean(week) : null,
    before: before.length >= MINST_FOR ? mean(before) : null };
}

function trend(data, name, last, count) {
  const days = dayList(last, count);
  // Seks døgn ekstra foran, så snittet er riktig fra første dag i grafen
  const longer = dayList(last, count + UKE - 1).map((day) => LES[name](data.days[day], day));
  const points = longer.slice(UKE - 1);
  return { days, points, line: points.map((_, i) => weekMean(longer, i + UKE - 1)), ...compare(points) };
}

// --- Søvn ---

const FASER = [["Dyp", "deepSleepSeconds"], ["REM", "remSleepSeconds"], ["Lett", "lightSleepSeconds"],
  ["Våken", "awakeSleepSeconds"]];

function phases(days, today) {
  const sleep = days[today]?.sleep;
  const list = FASER.map(([name, field]) => {
    const before = known(dayList(addDays(today, -1), 60).map((day) => orNull(days[day]?.sleep?.[field])));
    return { name, seconds: orNull(sleep?.[field]), usual: before.length >= 14 ? median(before) : null };
  });
  const total = list.reduce((sum, p) => sum + (p.seconds ?? 0), 0);
  if (!total) return null;
  return list.map((p) => ({ ...p, share: p.seconds === null ? null : p.seconds / total }));
}

// Eget anslag: Garmins grunnbehov minus søvnen (også dupper), lagt sammen for 14 netter.
export function sleepDebt(days, today) {
  const list = dayList(today, GJELD.netter);
  const needs = known(Object.keys(days).filter((day) => day <= today).sort()
    .map((day) => orNull(days[day]?.sleep?.sleepNeed?.baseline)));
  const need = needs.length ? needs.at(-1) * 60 : null; // Garmin oppgir minutter
  const nights = list.filter((day) => LES.varighet(days[day]) !== null);
  const slept = nights.reduce((sum, day) => sum + LES.varighet(days[day]) + (orNull(days[day].sleep.napTimeSeconds) ?? 0), 0);
  const enough = need !== null && nights.length >= GJELD.minst;
  const difference = enough ? need * nights.length - slept : null;
  return { need, nights: nights.length, slept, wanted: need === null ? null : need * nights.length,
    debt: enough ? Math.max(0, difference) : null, perNight: enough ? difference / nights.length : null };
}

function bedtime(data, last, count) {
  const days = dayList(last, count);
  const points = days.map((day) => LES.leggetid(data.days[day], day));
  const all = known(points);
  if (all.length < MINST_FOR) return { days, points, usual: null };
  const usual = median(all);
  const near = (values) => values.filter((v) => Math.abs(v - usual) <= LEGGETID_SLINGRING).length;
  const week = known(points.slice(-UKE));
  const before = known(points.slice(0, -UKE));
  return { days, points, usual, week: week.length, weekNear: near(week),
    beforeShare: before.length >= MINST_FOR ? near(before) / before.length : null };
}

export function sleepPage(data, count, now = new Date()) {
  const today = analyse(data, now);
  const last = today.state.today;
  return { today, phases: phases(data.days, last), debt: sleepDebt(data.days, last),
    duration: trend(data, "varighet", last, count), score: trend(data, "score", last, count),
    bedtime: bedtime(data, last, count) };
}

// --- Restitusjon ---

function bodyTrend(data, name, last, count) {
  const days = dayList(last, count);
  const all = days.map((day) => signal(data.days, day, name));
  return { days, points: all.map((s) => s.night), line: all.map((s) => (s.night === null ? null : s.value)),
    band: all.map((s) => s.normal) };
}

export function recoveryPage(data, count, now = new Date()) {
  const today = analyse(data, now);
  const last = today.state.today;
  // Stress er et snitt for hele døgnet. Dagen dataene ble hentet, er ikke ferdig og tas ikke med.
  const fetched = osloText(new Date(data.fetchedAt)).slice(0, 10);
  const lastWhole = addDays(fetched < last ? fetched : last, -1);
  return { today, hrv: bodyTrend(data, "hrv", last, count), hvilepuls: bodyTrend(data, "hvilepuls", last, count),
    stress: trend(data, "stress", lastWhole, count), battery: trend(data, "battery", last, count) };
}
