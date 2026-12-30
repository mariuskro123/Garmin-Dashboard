// Alle beregninger bak siden «I dag». Ingen visning her, så reglene kan testes for seg.
// Grensene er egne anslag, ikke Garmin-tall. De er samlet i REGLER så de er lette å endre.

export const REGLER = {
  normalDager: 60, // normalnivået bygger på de siste 60 dagene
  minstDager: 14, // færre målinger enn dette gir ikke noe normalnivå
  godtGrunnlag: 28, // færre enn dette gir begrenset sikkerhet
  vekt: { hrv: 0.5, hvilepuls: 0.3, bodyBattery: 0.2 }, // HRV teller mest i dagsformen
  formUnder: 40, // 50 er normalt
  formKlartUnder: 25,
  kortSovn: 5 * 3600,
  belastningLav: 0.8, // siste 7 dager delt på en vanlig uke
  belastningHoy: 1.3,
  belastningMyeHoyere: 1.5,
  muskelMinutter: 60, // så mye mer styrke og klatring enn vanlig før det teller
  timerMellomHarde: 48,
  minstOkter: 4, // økter i de fire ukene vi sammenligner med
};

const DAY = 86_400_000;
const HOUR = 3_600_000;
const IDRETT = { styrke: "Styrke", klatring: "Klatring", padel: "Padel", sykling: "Sykling",
  gåtur: "Gåtur", løping: "Løping" };
const MUSKEL = new Set(["styrke", "klatring"]); // idretter der puls trolig viser for lite

// --- Datoer. Alt regnes i norsk klokketid ---

const osloFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Oslo", dateStyle: "short", timeStyle: "medium",
});
export const osloText = (date) => osloFormat.format(date); // «2026-12-30 08:17:00»
const clock = (text) => Date.parse(`${text.slice(0, 19).replace(" ", "T")}Z`); // bare til å regne avstander
const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function quantile(sorted, q) {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}

// --- Normalnivå ---

// Midten er medianen. Normalområdet dekker omtrent to av tre dager, så enkeltdager med
// ekstreme tall flytter det lite. «minst» hindrer at helt små utslag blir til avvik.
export function normalLevel(values, minSpread) {
  if (values.length < REGLER.minstDager) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = quantile(sorted, 0.5);
  const spread = Math.max((quantile(sorted, 0.84) - quantile(sorted, 0.16)) / 2, minSpread);
  return { middle, spread, low: middle - spread, high: middle + spread, count: values.length };
}

const MEASURES = {
  hrv: { read: (d) => d?.hrv?.lastNightAvg, minSpread: 2, better: 1 },
  hvilepuls: { read: (d) => d?.restingHeartRate, minSpread: 1, better: -1 },
  bodyBattery: { read: (d) => d?.summary?.bodyBattery?.maxValue, minSpread: 3, better: 1 },
  sovn: { read: (d) => d?.sleep?.sleepTimeSeconds, minSpread: 20 * 60, better: 1 },
};

function measure(days, today, name) {
  const { read, minSpread, better } = MEASURES[name];
  const history = [];
  for (let n = 1; n <= REGLER.normalDager; n++) {
    const value = read(days[addDays(today, -n)]);
    if (isNumber(value)) history.push(value);
  }
  const value = read(days[today]);
  const normal = normalLevel(history, minSpread);
  const has = isNumber(value);
  // Avvik: 0 er normalt, pluss er bedre, minus er dårligere.
  const deviation = has && normal ? ((value - normal.middle) / normal.spread) * better : null;
  const side = deviation === null || Math.abs(value - normal.middle) <= normal.spread
    ? 0 : Math.sign(value - normal.middle);
  return { value: has ? value : null, normal, deviation, side, better };
}

// --- Dagsform og søvn ---

function readiness(measures) {
  const used = Object.keys(REGLER.vekt).filter((name) => measures[name].deviation !== null);
  if (used.length < 2) return { score: null, used, level: null };
  let sum = 0;
  let weight = 0;
  for (const name of used) {
    sum += clamp(measures[name].deviation, -2.5, 2.5) * REGLER.vekt[name];
    weight += REGLER.vekt[name];
  }
  const score = Math.round(50 + (20 * sum) / weight);
  const level = score < REGLER.formKlartUnder ? 2 : score < REGLER.formUnder ? 1 : 0;
  return { score, used, level };
}

export function formText({ score }) {
  if (score < REGLER.formKlartUnder) return "klart under normalt";
  if (score < REGLER.formUnder) return "litt under normalt";
  return score > 100 - REGLER.formUnder ? "over normalt" : "som normalt";
}

function sleepCard(days, today, measured) {
  const nights = [];
  for (let n = 0; n < 7; n++) {
    const seconds = MEASURES.sovn.read(days[addDays(today, -n)]);
    if (isNumber(seconds)) nights.push(seconds);
  }
  const { value, deviation } = measured;
  let level = null;
  if (value !== null && value < REGLER.kortSovn) level = 2;
  else if (deviation !== null) level = deviation < -2 ? 2 : deviation < -1 ? 1 : 0;
  const score = days[today]?.sleep?.sleepScores?.overall?.value;
  return {
    ...measured, level,
    score: isNumber(score) ? score : null,
    weekAverage: nights.length >= 4 ? nights.reduce((a, b) => a + b, 0) / nights.length : null,
    weekNights: nights.length,
  };
}

// --- Økter og belastning ---

export function sportOf(typeKey) {
  const key = String(typeKey ?? "");
  if (key.includes("strength")) return "styrke";
  if (/climbing|bouldering/.test(key) && !/stair|floor/.test(key)) return "klatring";
  if (/padel|paddelball/.test(key)) return "padel"; // Garmin kaller padel «paddelball»
  if (/cycling|biking|ride/.test(key) && !key.includes("motor")) return "sykling";
  if (/walking|hiking/.test(key)) return "gåtur";
  if (key.includes("running")) return "løping";
  return null;
}

function readSessions(activities, asOf, nowClock) {
  return activities.map((a) => {
    const typeKey = a.activityType?.typeKey;
    const sport = sportOf(typeKey);
    return {
      sport,
      name: IDRETT[sport] ?? `Annet (${typeKey ?? "ukjent type"})`,
      muscle: MUSKEL.has(sport),
      day: a.startTimeLocal.slice(0, 10),
      time: a.startTimeLocal.slice(11, 16),
      minutes: isNumber(a.duration) ? a.duration / 60 : null,
      load: isNumber(a.activityTrainingLoad) ? a.activityTrainingLoad : null,
      hoursAgo: (nowClock - clock(a.startTimeLocal)) / HOUR,
      beforeFetch: (asOf - clock(a.startTimeLocal)) / HOUR,
    };
  }).filter((s) => s.beforeFetch >= 0).sort((a, b) => a.hoursAgo - b.hoursAgo);
}

const total = (sessions, field) => sessions.reduce((sum, s) => sum + (s[field] ?? 0), 0);

function loadCard(sessions, days, asOf) {
  const week = sessions.filter((s) => s.beforeFetch < 7 * 24);
  const before = sessions.filter((s) => s.beforeFetch >= 7 * 24 && s.beforeFetch < 35 * 24);
  const firstDay = Object.keys(days).sort()[0];
  const longEnough = firstDay !== undefined && asOf - Date.parse(firstDay) >= 35 * DAY;
  const value = total(week, "load");
  const usual = total(before, "load") / 4;
  const muscle = week.filter((s) => s.muscle);
  const muscleMinutes = total(muscle, "minutes");
  const muscleUsual = total(before.filter((s) => s.muscle), "minutes") / 4;
  const enough = longEnough && usual > 0
    && before.filter((s) => s.load !== null).length >= REGLER.minstOkter;
  const ratio = enough ? value / usual : null;
  const moreMuscle = longEnough
    && muscleMinutes - muscleUsual >= REGLER.muskelMinutter
    && muscleMinutes > muscleUsual * REGLER.belastningHoy;
  let level = null;
  if (enough) {
    level = ratio >= REGLER.belastningMyeHoyere ? 2
      : ratio >= REGLER.belastningHoy || moreMuscle ? 1 : 0;
  }
  return {
    value, usual, ratio, level, moreMuscle, muscleMinutes, muscleUsual, longEnough,
    muscleCount: muscle.length, count: week.length,
    withoutLoad: week.filter((s) => s.load === null).length, week,
  };
}

// Hard økt: blant den fjerdedelen med høyest belastning de siste 90 dagene.
function lastHard(sessions) {
  const loads = sessions.filter((s) => s.hoursAgo < 90 * 24 && s.load !== null).map((s) => s.load);
  if (loads.length < 8) return null;
  const limit = quantile(loads.sort((a, b) => a - b), 0.75);
  return sessions.find((s) => s.load !== null && s.load >= limit) ?? null;
}

// --- Anbefaling ---

const FORSLAG = {
  hard: {
    styrke: "En tung styrkeøkt",
    klatring: "Klatring med harde forsøk og lange pauser",
    padel: "Padel i høyt tempo",
    sykling: "Sykkelintervaller, for eksempel 4 × 8 minutter",
  },
  vanlig: {
    styrke: "Styrke, med et par repetisjoner i reserve i hvert sett",
    klatring: "Klatring på middels nivå",
    padel: "Padel i vanlig tempo",
    sykling: "En jevn sykkeltur på 60 til 90 minutter",
  },
};

// Den av idrettene du har drevet med de siste seks ukene, som det er lengst siden sist.
function pickSport(sessions, muscleRecent) {
  const latest = new Map();
  for (const s of sessions) {
    if (FORSLAG.hard[s.sport] && s.hoursAgo < 42 * 24 && !latest.has(s.sport)) latest.set(s.sport, s);
  }
  const options = [...latest.values()].filter((s) => !(muscleRecent && s.muscle));
  return options.at(-1) ?? null; // øktene er sortert med nyeste først
}

function easyPulse(zones) {
  const row = zones?.find((z) => z.sport === "CYCLING") ?? zones?.find((z) => z.sport === "DEFAULT");
  return isNumber(row?.zone3Floor) ? row.zone3Floor : null;
}

const daysAgo = (session, today) => {
  const n = Math.round((Date.parse(today) - Date.parse(session.day)) / DAY);
  return n === 0 ? "i dag" : n === 1 ? "i går" : `for ${n} dager siden`;
};

function recommend({ today, state, form, sleep, load, sessions, zones, measures }) {
  const reasons = [];
  const doubts = [];
  if (state.age > 1) {
    return { kind: "ingen", title: "Ingen anbefaling i dag", sure: "ingen", reasons, doubts,
      text: `Dataene er ${state.age} dager gamle. De sier for lite om formen din nå.` };
  }
  if (form.score === null && load.level === null) {
    return { kind: "ingen", title: "Ingen anbefaling i dag", sure: "ingen", reasons, doubts,
      text: "Både dagsformen og den vanlige belastningen din mangler, så det er ikke noe å bygge på." };
  }

  const hard = lastHard(sessions);
  const hardRecent = hard && hard.hoursAgo < REGLER.timerMellomHarde ? hard : null;
  const muscleRecent = sessions.find((s) => s.muscle && s.hoursAgo < REGLER.timerMellomHarde);
  const trainedToday = sessions.find((s) => s.day === today && s.sport !== "gåtur");

  let strain = 0;
  if (form.score !== null) {
    strain += form.level;
    reasons.push(`Dagsformen er ${formText(form)} (${form.score} av 100, der 50 er normalt).`);
  }
  if (sleep.level !== null) {
    strain += sleep.level;
    reasons.push(sleep.level === 0 ? "Du sov omtrent som vanlig eller mer."
      : sleep.value < REGLER.kortSovn ? "Du sov under fem timer."
        : sleep.level === 1 ? "Du sov kortere enn du pleier." : "Du sov mye kortere enn du pleier.");
  }
  if (load.level !== null) {
    strain += load.level;
    if (load.ratio >= REGLER.belastningHoy) {
      reasons.push("Du har trent mer de siste 7 dagene enn i en vanlig uke.");
    } else if (load.level > 0) {
      reasons.push("Pulsbelastningen er ikke høy, men du har hatt klart mer styrke og klatring enn vanlig.");
    } else if (load.ratio < REGLER.belastningLav) {
      reasons.push("Du har trent mindre de siste 7 dagene enn i en vanlig uke.");
    } else {
      reasons.push("Belastningen de siste 7 dagene er som i en vanlig uke.");
    }
  }
  if (hardRecent) {
    if (hardRecent.hoursAgo < 30) strain += 1;
    reasons.push(`Siste harde økt var ${hardRecent.name.toLowerCase()} ${daysAgo(hardRecent, today)}.`);
  }
  if (muscleRecent && muscleRecent !== hardRecent) {
    reasons.push(`Du hadde ${muscleRecent.name.toLowerCase()} ${daysAgo(muscleRecent, today)}. `
      + "Puls viser trolig for lite av den belastningen, så musklene får hvile først.");
  }

  // Hva vi er usikre på
  if (state.age === 1) doubts.push("Økter etter siste henting i går er ikke med.");
  if (!state.nightOk) doubts.push("Siste natt mangler.");
  else if (form.score === null) doubts.push("For få målinger til å regne ut dagsformen.");
  else {
    const missing = Object.keys(REGLER.vekt).filter((name) => !form.used.includes(name));
    const label = { hrv: "HRV", hvilepuls: "hvilepuls", bodyBattery: "Body Battery" };
    if (missing.length) doubts.push(`Dagsformen er regnet uten ${missing.map((m) => label[m]).join(" og ")}.`);
    if (form.used.some((name) => measures[name].normal.count < REGLER.godtGrunnlag)) {
      doubts.push(`Normalnivået ditt bygger på færre enn ${REGLER.godtGrunnlag} målinger.`);
    }
  }
  if (load.level === null) doubts.push("For få økter til å vite hva en vanlig uke er for deg.");
  if (load.withoutLoad) doubts.push(`${load.withoutLoad} av øktene siste 7 dager mangler belastningstall.`);

  // 0 hard, 1 vanlig, 2 rolig, 3 hvile
  let step = Math.min(strain, 3);
  if (step === 0 && (hardRecent || doubts.length || form.score < 50)) step = 1;
  const pulse = easyPulse(zones);
  const easy = "Rolig sykling eller en gåtur på 30 til 60 minutter"
    + (pulse ? `, med puls under ${pulse}` : "");

  let title;
  let text;
  if (trainedToday) {
    title = "Dagens økt er gjort";
    text = `${trainedToday.name} kl. ${trainedToday.time.replace(":", ".")} er registrert. Ta resten av dagen rolig.`;
  } else if (step === 3) {
    title = "Ta en hviledag";
    text = "Flere tall peker mot at kroppen trenger ro. Gå gjerne en rolig tur.";
  } else if (step === 2) {
    title = "Hold det rolig";
    text = `${easy}.`;
  } else {
    title = step === 0 ? "Klar for en hard økt" : "Kjør en vanlig økt";
    const pick = pickSport(sessions, muscleRecent);
    text = pick
      ? `${FORSLAG[step === 0 ? "hard" : "vanlig"][pick.sport]}. Forrige gang var ${daysAgo(pick, today)}.`
      : `${easy}.`;
    if (!pick) title = "Hold det rolig";
  }
  if (form.score === null) {
    return { kind: "usikker", title: "For lite data til en sikker anbefaling", sure: "lav",
      text: trainedToday ? `${title}. ${text}`
        : `Et forsiktig forslag ut fra ${load.level === null ? "det som finnes" : "treningen alene"}: ${title.toLowerCase()}${step < 2 ? " hvis du kjenner deg uthvilt" : ""}. ${text}`,
      reasons, doubts };
  }
  return { kind: ["hard", "vanlig", "rolig", "hvile"][step], title, text, reasons, doubts,
    sure: doubts.length ? "begrenset" : "god" };
}

// --- Alt samlet ---

export function analyse(data, now = new Date()) {
  const today = osloText(now).slice(0, 10);
  const fetched = osloText(new Date(data.fetchedAt));
  const asOf = clock(fetched); // belastning regnes fram til siste henting, ikke lenger
  const age = Math.round((Date.parse(today) - Date.parse(fetched.slice(0, 10))) / DAY);

  const measures = {};
  for (const name of Object.keys(MEASURES)) measures[name] = measure(data.days, today, name);
  const nightOk = measures.sovn.value !== null;
  // Uten registrert søvn kan hvilepuls og Body Battery stamme fra våken tid. Da brukes de ikke.
  if (!nightOk) {
    for (const name of Object.keys(REGLER.vekt)) {
      Object.assign(measures[name], { value: null, deviation: null, side: 0 });
    }
  }
  const state = { today, fetched, age, nightOk };
  const form = readiness(measures);
  const sleep = sleepCard(data.days, today, measures.sovn);
  const sessions = readSessions(data.activities, asOf, clock(osloText(now)));
  const load = loadCard(sessions, data.days, asOf);
  const advice = recommend({ today, state, form, sleep, load, sessions, measures,
    zones: data.heartRateZones });
  const unknown = [...new Set(load.week.filter((s) => !s.sport).map((s) => s.name))];
  return { state, measures, form, sleep, load, advice, unknown };
}
