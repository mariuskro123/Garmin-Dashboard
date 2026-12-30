// Alle beregninger bak siden «I dag». «Restitusjon» og «Søvn» bruker de samme. Ingen visning her, så reglene kan testes for seg.
// Grensene er egne anslag, ikke Garmin-tall. De er samlet i REGLER så de er lette å endre.

export const REGLER = {
  // Kroppens svar: snittet av de siste 7 nettene mot de 60 dagene før dem
  netter: 7,
  minstNetter: 4,
  normalDager: 60,
  minstDager: 30,
  avvik: 0.5, // standardavvik. Vanlig grense for HRV i idrett (AIS). For hvilepuls er den vårt valg
  uvanligHoyHrv: 1, // standardavvik over snittet. Vårt valg, svakt faglig grunnlag
  klartLavNatt: 2, // én natt så langt under snittet er nok til å droppe hard økt. Vårt valg
  // Trening: siste 7 dager mot dine egne uker
  uker: 12,
  minstUker: 8,
  lavUke: 0.2, // lavere enn de 20 prosent roligste ukene
  hoyUke: 0.8, // høyere enn 80 prosent av ukene
  minstForskjell: 0.1, // og minst 10 prosent fra en middels uke
  // Resten
  sovnMinstDager: 14,
  kortSovn: 5 * 3600,
  timerMellomHarde: 48,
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
export const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function quantile(sorted, q) {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}

// --- HRV og hvilepuls: sju netter mot de 60 dagene før ---

const SIGNALS = {
  // HRV regnes på logaritmen, som er vanlig fordi tallene er skjevt fordelt.
  hrv: { read: (d) => d?.hrv?.lastNightAvg, to: Math.log, from: Math.exp, minSd: 0.03 },
  // Hvilepuls uten registrert søvn kan stamme fra våken tid. Da brukes den ikke.
  hvilepuls: { read: (d) => (d?.sleep ? d.restingHeartRate : null), to: (x) => x, from: (x) => x, minSd: 1 },
};

export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// Brukes også av «Restitusjon», så sidene alltid regner likt.
export function signal(days, today, name) {
  const { read, to, from, minSd } = SIGNALS[name];
  const collect = (first, count) => {
    const values = [];
    for (let n = first; n < first + count; n++) {
      const value = read(days[addDays(today, -n)]);
      if (isNumber(value) && value > 0) values.push(to(value));
    }
    return values;
  };
  const nights = collect(0, REGLER.netter);
  const before = collect(REGLER.netter, REGLER.normalDager);
  const night = read(days[today]);
  const result = {
    night: isNumber(night) ? night : null, nights: nights.length, count: before.length,
    value: null, normal: null, side: null, veryHigh: false, nightLow: false,
  };
  if (nights.length >= REGLER.minstNetter) result.value = from(mean(nights));
  if (before.length < REGLER.minstDager) return result;
  const middle = mean(before);
  const sd = Math.max(minSd,
    Math.sqrt(before.reduce((sum, x) => sum + (x - middle) ** 2, 0) / (before.length - 1)));
  result.normal = { low: from(middle - REGLER.avvik * sd), high: from(middle + REGLER.avvik * sd) };
  if (result.value !== null) {
    result.side = result.value < result.normal.low ? -1 : result.value > result.normal.high ? 1 : 0;
    result.veryHigh = result.value > from(middle + REGLER.uvanligHoyHrv * sd);
  }
  result.nightLow = result.night !== null && result.night < from(middle - REGLER.klartLavNatt * sd);
  return result;
}

// --- Dagsform. HRV avgjør, og hvilepuls kan forsterke ---

export const FORM = {
  under: { level: 2, title: "Lav", text: "HRV er lav og hvilepulsen høy" },
  hrvLav: { level: 1, title: "Litt lav", text: "HRV er lavere enn normalt" },
  nattLav: { level: 1, title: "Litt lav", text: "Svært lav HRV i natt" },
  hrvHoy: { level: 1, title: "Usikker", text: "HRV er uvanlig høy" },
  normal: { level: 0, title: "Normal", text: "HRV er som normalt" },
  litHoy: { level: 0, title: "Normal", text: "HRV er litt over normalt" },
};

function readiness({ hrv, hvilepuls }) {
  let state = null;
  if (hrv.side !== null) {
    if (hrv.side < 0) state = hvilepuls.side > 0 ? "under" : "hrvLav";
    else if (hrv.nightLow) state = "nattLav";
    else if (hrv.veryHigh) state = "hrvHoy";
    else state = hrv.side > 0 ? "litHoy" : "normal";
  }
  return { state, level: state ? FORM[state].level : null };
}

// --- Søvn: siste natt mot medianen av de siste 60 dagene ---

const sleepSeconds = (d) => d?.sleep?.sleepTimeSeconds;

function sleepCard(days, today) {
  const history = [];
  for (let n = 1; n <= REGLER.normalDager; n++) {
    const value = sleepSeconds(days[addDays(today, -n)]);
    if (isNumber(value)) history.push(value);
  }
  history.sort((a, b) => a - b);
  let normal = null;
  if (history.length >= REGLER.sovnMinstDager) {
    const middle = quantile(history, 0.5);
    // Normalområdet dekker omtrent to av tre netter, og er minst 20 minutter til hver side.
    const spread = Math.max((quantile(history, 0.84) - quantile(history, 0.16)) / 2, 20 * 60);
    normal = { middle, spread, low: middle - spread, high: middle + spread };
  }
  const seconds = sleepSeconds(days[today]);
  const value = isNumber(seconds) ? seconds : null;
  const deviation = value !== null && normal ? (value - normal.middle) / normal.spread : null;
  let level = null;
  if (value !== null && value < REGLER.kortSovn) level = 2;
  else if (deviation !== null) level = deviation < -2 ? 2 : deviation < -1 ? 1 : 0;
  const week = [];
  for (let n = 0; n < 7; n++) {
    const night = sleepSeconds(days[addDays(today, -n)]);
    if (isNumber(night)) week.push(night);
  }
  const score = days[today]?.sleep?.sleepScores?.overall?.value;
  return {
    value, normal, level, side: deviation === null || Math.abs(deviation) <= 1 ? 0 : Math.sign(deviation),
    score: isNumber(score) ? score : null, weekAverage: week.length >= 4 ? mean(week) : null,
  };
}

// --- Trening: siste 7 dager mot dine egne uker ---

export function sportOf(typeKey) {
  const key = String(typeKey ?? "");
  if (key.includes("strength")) return "styrke";
  if (/climbing|bouldering/.test(key) && !/stair|floor/.test(key)) return "klatring";
  if (/padd?el/.test(key)) return "padel"; // Garmin skriver «paddel» i typen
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

// Plasser siste uke blant dine egne uker. side: -1 lav, 0 vanlig, 1 høy, null for lite data.
function compareWeeks(value, weeks) {
  const active = weeks.filter((w) => w > 0).length;
  if (weeks.length < REGLER.minstUker || active < weeks.length / 3) {
    return { value, normal: null, middle: null, side: null };
  }
  const sorted = [...weeks].sort((a, b) => a - b);
  const [low, middle, high] = [REGLER.lavUke, 0.5, REGLER.hoyUke].map((q) => quantile(sorted, q));
  let side = 0;
  if (value > high && value > middle * (1 + REGLER.minstForskjell)) side = 1;
  if (value < low && value < middle * (1 - REGLER.minstForskjell)) side = -1;
  return { value, normal: { low, high }, middle, side };
}

function training(sessions, days, asOf) {
  const firstDay = Object.keys(days).sort()[0];
  const history = firstDay === undefined ? 0 : Math.floor((asOf - Date.parse(firstDay)) / (7 * DAY));
  const between = (from, to) => sessions.filter((s) => s.beforeFetch >= from * 24 && s.beforeFetch < to * 24);
  const week = between(0, 7);
  const earlier = [];
  for (let n = 1; n <= Math.min(REGLER.uker, history - 1); n++) earlier.push(between(n * 7, n * 7 + 7));
  const isMuscle = (s) => s.muscle;
  const isPulse = (s) => !s.muscle;
  const pulse = compareWeeks(total(week.filter(isPulse), "load"),
    earlier.map((w) => total(w.filter(isPulse), "load")));
  const muscle = compareWeeks(total(week.filter(isMuscle), "minutes"),
    earlier.map((w) => total(w.filter(isMuscle), "minutes")));
  const sides = [pulse.side, muscle.side].filter((side) => side !== null);
  // Høy hvis én av dem er høy. Lav bare hvis ingen er vanlig eller høy.
  const side = sides.length === 0 ? null : sides.includes(1) ? 1 : sides.includes(0) ? 0 : -1;
  return {
    week, pulse, muscle, side, weeks: earlier.length,
    withoutLoad: week.filter((s) => !s.muscle && s.load === null).length,
  };
}

// Belastning meldes som høy bare når treningen er høy og kroppen samtidig svarer.
export const BELASTNING = {
  hoy: { level: 2, title: "Høy", text: "Mye trening, og kroppen viser det" },
  taales: { level: 0, title: "Mye trening", text: "Du ser ut til å tåle den" },
  annet: { level: 1, title: "Uklar", text: "Noe annet enn trening kan belaste deg" },
  vanlig: { level: 0, title: "Normal", text: "Vanlig treningsuke" },
  lav: { level: 0, title: "Lav", text: "Mindre trening enn vanlig" },
};

function loadState(train, body) {
  if (train.side === null || body.hrv.side === null || body.hvilepuls.side === null) return null;
  const strained = body.hrv.side < 0 && body.hvilepuls.side > 0;
  if (strained) return train.side > 0 ? "hoy" : "annet";
  return train.side > 0 ? "taales" : train.side < 0 ? "lav" : "vanlig";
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

function recommend({ today, state, body, form, sleep, train, load, sessions, zones }) {
  const reasons = [];
  const doubts = [];
  if (state.age > 1) {
    return { kind: "ingen", title: "Ingen anbefaling i dag", sure: "ingen", reasons, doubts,
      text: `Dataene er ${state.age} dager gamle. De sier for lite om formen din nå.` };
  }
  if (form.state === null && train.side === null) {
    return { kind: "ingen", title: "Ingen anbefaling i dag", sure: "ingen", reasons, doubts,
      text: "Det er for få netter med HRV og for få uker med trening til å vite hva som er normalt for deg." };
  }

  const hard = lastHard(sessions);
  const hardRecent = hard && hard.hoursAgo < REGLER.timerMellomHarde ? hard : null;
  const muscleRecent = sessions.find((s) => s.muscle && s.hoursAgo < REGLER.timerMellomHarde);
  const trainedToday = sessions.find((s) => s.day === today && s.sport !== "gåtur");

  // HRV står først fordi den veier tyngst. Lav HRV alene er nok til å droppe hard økt.
  let strain = form.level ?? 0;
  const nights = "de siste 7 nettene";
  if (form.state) {
    reasons.push({
      under: `HRV har vært lavere og hvilepulsen høyere enn normalt ${nights}.`,
      hrvLav: `HRV har vært lavere enn normalt ${nights}. Hvilepulsen bekrefter det ikke, så dette er et svakere tegn.`,
      nattLav: "HRV i natt var svært lav for deg, selv om snittet for uka er normalt.",
      hrvHoy: `HRV har vært uvanlig høy ${nights}. Det kan være god restitusjon, men også et tegn på slitenhet. Forskningen er usikker, så rådet er litt forsiktig.`,
      normal: `HRV har vært som normalt ${nights}.`,
      litHoy: `HRV har vært litt over normalt ${nights}. Det teller verken for eller imot.`,
    }[form.state]);
  }
  if (body.hvilepuls.side > 0 && form.state !== "under") {
    reasons.push(`Hvilepulsen har vært litt høy ${nights}, men det er ikke nok alene.`);
  }
  if (train.side !== null) {
    if (train.side > 0) strain += 1;
    const what = train.pulse.side > 0 && train.muscle.side > 0 ? "Både belastningen og tiden på styrke og klatring er"
      : train.muscle.side > 0 ? "Tiden på styrke og klatring er" : "Belastningen fra sykling, padel og andre økter er";
    reasons.push(train.side > 0 ? `${what} høyere enn i de fleste av ukene dine.`
      : train.side < 0 ? "Du har trent mindre enn i de fleste av ukene dine."
        : "Du har trent omtrent som i en vanlig uke.");
  }
  if (load === "annet") {
    reasons.push("Treningen forklarer trolig ikke avviket. Dårlig søvn, sykdom, alkohol eller stress kan gi samme utslag.");
  }
  if (sleep.level !== null) {
    strain += sleep.level;
    reasons.push(sleep.level === 0 ? "Du sov omtrent som vanlig eller mer."
      : sleep.value < REGLER.kortSovn ? "Du sov under fem timer."
        : sleep.level === 1 ? "Du sov kortere enn du pleier." : "Du sov mye kortere enn du pleier.");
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
  else if (body.hrv.night === null) doubts.push("HRV for siste natt mangler.");
  if (form.state === null) doubts.push("For få netter med HRV til å vurdere dagsformen.");
  else if (body.hvilepuls.side === null) doubts.push("For få netter med hvilepuls.");
  if (train.side === null) doubts.push("For få uker med trening til å vite hva som er vanlig for deg.");
  if (train.withoutLoad) doubts.push(`${train.withoutLoad} av øktene siste 7 dager mangler belastningstall.`);

  // 0 hard, 1 vanlig, 2 rolig, 3 hvile
  let step = Math.min(strain, 3);
  if (step === 0 && (hardRecent || doubts.length)) step = 1;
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
  if (!state.nightOk || form.state === null) {
    return { kind: "usikker", title: "For lite data til en sikker anbefaling", sure: "lav",
      text: trainedToday ? `${title}. ${text}`
        : `Et forsiktig forslag ut fra det som finnes: ${title.toLowerCase()}${step < 2 ? " hvis du kjenner deg uthvilt" : ""}. ${text}`,
      reasons, doubts };
  }
  return { kind: ["hard", "vanlig", "rolig", "hvile"][step], title, text, reasons, doubts,
    sure: doubts.length ? "begrenset" : "god" };
}

// --- Alt samlet ---

export function analyse(data, now = new Date()) {
  const today = osloText(now).slice(0, 10);
  const fetched = osloText(new Date(data.fetchedAt));
  const asOf = clock(fetched); // trening regnes fram til siste henting, ikke lenger
  const age = Math.round((Date.parse(today) - Date.parse(fetched.slice(0, 10))) / DAY);

  const body = { hrv: signal(data.days, today, "hrv"), hvilepuls: signal(data.days, today, "hvilepuls") };
  const sleep = sleepCard(data.days, today);
  const state = { today, fetched, age, nightOk: sleep.value !== null };
  const form = readiness(body);
  const sessions = readSessions(data.activities, asOf, clock(osloText(now)));
  const train = training(sessions, data.days, asOf);
  const load = loadState(train, body);
  const battery = data.days[today]?.summary?.bodyBattery?.maxValue;
  const advice = recommend({ today, state, body, form, sleep, train, load, sessions,
    zones: data.heartRateZones });
  const unknown = [...new Set(train.week.filter((s) => !s.sport).map((s) => s.name))];
  return { state, body, form, sleep, train, load, advice, unknown,
    battery: state.nightOk && isNumber(battery) ? battery : null };
}

// Hva reglene ville sagt på hver av de tidligere dagene. Dager uten nok data hoppes over.
export function history(data) {
  const counts = { dager: 0, belastning: {}, form: {}, raad: {} };
  const last = osloText(new Date(data.fetchedAt)).slice(0, 10);
  for (const day of Object.keys(data.days).sort()) {
    if (day > last) break;
    const morning = new Date(`${day}T08:00:00Z`);
    const { form, load, advice } = analyse({ ...data, fetchedAt: morning.toISOString() }, morning);
    if (!load || !form.state) continue;
    counts.dager += 1;
    counts.belastning[load] = (counts.belastning[load] ?? 0) + 1;
    counts.form[form.state] = (counts.form[form.state] ?? 0) + 1;
    counts.raad[advice.kind] = (counts.raad[advice.kind] ?? 0) + 1;
  }
  return counts;
}
