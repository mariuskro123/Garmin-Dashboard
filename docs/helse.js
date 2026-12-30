// Beregninger bak «Restitusjon». Ingen visning her, så de kan testes for seg.
// Alt som også vises på «I dag», regnes av beregn.js, så sidene alltid er enige.
import { addDays, analyse, mean, quantile, signal, sleepCard } from "./beregn.js";

export const PERIODER = [[30, "30 dager"], [90, "90 dager"], [182, "6 måneder"]];
const UKE = 7;
const MINST_UKE = 4; // av de 7 siste nettene, som på «I dag»
const MINST_FOR = 7; // netter tidligere i perioden, for å ha noe å sammenligne med
const MINST_VANLIG = 14; // netter for å si hva som er vanlig for en søvnfase

const orNull = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const known = (values) => values.filter((v) => v !== null);
const average = (values, least) => (values.length >= least ? mean(values) : null);

export const dayList = (last, count) => Array.from({ length: count }, (_, n) => addDays(last, n - count + 1));

// --- HRV og hvilepuls: samme funksjon som «I dag», regnet for hvert døgn ---

function bodyTrend(days, name, list) {
  const all = list.map((day) => signal(days, day, name));
  const points = all.map((s) => s.night);
  return { days: list, points, band: all.map((s) => s.normal),
    // Snittet vises bare for netter med måling, så hull i dataene også blir hull i linjen.
    line: all.map((s) => (s.night === null ? null : s.value)),
    now: all.at(-1).value, before: average(known(points.slice(0, -UKE)), MINST_FOR) };
}

// --- Søvn ---

const LES = {
  varighet: (d) => orNull(d?.sleep?.sleepTimeSeconds),
  score: (d) => orNull(d?.sleep?.sleepScores?.overall?.value),
};

function sleepTrend(days, name, list) {
  // Seks netter ekstra foran, så snittet er riktig fra første natt i grafen
  const longer = dayList(list.at(-1), list.length + UKE - 1).map((day) => LES[name](days[day]));
  const week = (i) => average(known(longer.slice(i, i + UKE)), MINST_UKE);
  const points = longer.slice(UKE - 1);
  return { days: list, points, line: points.map((v, i) => (v === null ? null : week(i))),
    now: week(list.length - 1), before: average(known(points.slice(0, -UKE)), MINST_FOR) };
}

const FASER = [["Dyp", "deepSleepSeconds"], ["REM", "remSleepSeconds"], ["Lett", "lightSleepSeconds"],
  ["Våken", "awakeSleepSeconds"]];

function phases(days, today) {
  const read = (day, field) => orNull(days[day]?.sleep?.[field]);
  const earlier = dayList(addDays(today, -1), 60);
  const list = FASER.map(([name, field]) => {
    const before = known(earlier.map((day) => read(day, field))).sort((a, b) => a - b);
    return { name, seconds: read(today, field), usual: before.length >= MINST_VANLIG ? quantile(before, 0.5) : null };
  });
  return list.every((p) => p.seconds === null) ? null : list;
}

export function recoveryPage(data, count, now = new Date()) {
  const today = analyse(data, now);
  const { days } = data;
  const last = today.state.today;
  const list = dayList(last, count);
  return { today, phases: phases(days, last),
    hrv: bodyTrend(days, "hrv", list), hvilepuls: bodyTrend(days, "hvilepuls", list),
    varighet: { ...sleepTrend(days, "varighet", list), band: list.map((day) => sleepCard(days, day).normal) },
    score: sleepTrend(days, "score", list) };
}
