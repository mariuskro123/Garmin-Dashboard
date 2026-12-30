// Beregninger bak siden «Trening». Ingen visning her, så de kan testes for seg.
import { osloText, sportOf } from "./beregn.js";

// distanse: idretter der distansen er viktig. For de andre er den tilfeldig eller finnes ikke.
export const GRUPPER = {
  styrke: { navn: "Styrke" },
  padel: { navn: "Padel" },
  klatring: { navn: "Klatring" },
  sykling: { navn: "Sykling", distanse: true },
  løping: { navn: "Løping", distanse: true },
  annet: { navn: "Annet" },
};
export const UKER = 8;

const TYPER = {
  road_biking: "Landeveissykling", indoor_cycling: "Innesykling", virtual_ride: "Virtuell sykling",
  mountain_biking: "Terrengsykling", gravel_cycling: "Grussykling", cycling: "Sykling",
  running: "Løping", treadmill_running: "Tredemølle", trail_running: "Terrengløping",
  indoor_climbing: "Innendørs klatring", bouldering: "Buldring", rock_climbing: "Klatring ute",
  strength_training: "Styrke", walking: "Gåtur", casual_walking: "Gåtur", hiking: "Fottur",
  lap_swimming: "Svømming", open_water_swimming: "Svømming ute", yoga: "Yoga", pilates: "Pilates",
  indoor_cardio: "Kondisjon inne", cardio_training: "Kondisjon", hiit: "HIIT",
  breathwork: "Pusteøvelse", mobility: "Bevegelighet", stretching: "Tøying",
  cross_country_skiing_ws: "Langrenn", skate_skiing_ws: "Langrenn, skøyting",
  resort_skiing_snowboarding_ws: "Alpint", other: "Annet",
};

const DAY = 86_400_000;
export const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const orNull = (value) => (isNumber(value) ? value : null);
export const pretty = (key) => String(key).replaceAll("_", " ").toLowerCase()
  .replace(/^./, (c) => c.toUpperCase());

export function groupOf(typeKey) {
  const sport = sportOf(typeKey);
  return GRUPPER[sport] ? sport : "annet";
}

function typeName(typeKey, group) {
  if (group === "padel") return "Padel";
  return TYPER[typeKey] ?? (typeKey ? pretty(typeKey) : "Ukjent type");
}

// Alle økter, nyeste først
export function sessions(data) {
  return data.activities.map((a) => {
    const typeKey = a.activityType?.typeKey;
    const group = groupOf(typeKey);
    const type = typeName(typeKey, group);
    return {
      id: String(a.activityId), group, type, raw: a,
      name: a.activityName && a.activityName !== type ? a.activityName : null,
      start: a.startTimeLocal, day: a.startTimeLocal.slice(0, 10),
      seconds: orNull(a.duration),
      meters: GRUPPER[group].distanse || group === "annet" ? positive(a.distance) : null,
      pulse: positive(a.averageHR), load: orNull(a.activityTrainingLoad),
    };
  }).sort((a, b) => (a.start < b.start ? 1 : -1));
}
const positive = (value) => (isNumber(value) && value > 0 ? value : null);

// --- Økter per uke. Ukene går fra mandag til søndag ---

export function mondayOf(day) {
  const time = Date.parse(day);
  return new Date(time - ((new Date(time).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

export function weekNumber(monday) { // ISO: uka hører til året torsdagen ligger i
  const thursday = new Date(Date.parse(monday) + 3 * DAY);
  return 1 + Math.floor((thursday - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / (7 * DAY));
}

// Antall økter per idrett og uke, eldste uke først. Bare idretter med økter i disse ukene er med.
// Uker som starter før de lagrede dataene, er ukjente og ikke null økter.
export function weeklyCounts(data, count = UKER) {
  const current = mondayOf(osloText(new Date(data.fetchedAt)).slice(0, 10));
  const firstDay = Object.keys(data.days).sort()[0];
  const weeks = Array.from({ length: count }, (_, n) => {
    const start = new Date(Date.parse(current) - (count - 1 - n) * 7 * DAY).toISOString().slice(0, 10);
    return { start, number: weekNumber(start), known: start >= firstDay, current: start === current, total: 0 };
  });
  const counts = Object.fromEntries(Object.keys(GRUPPER).map((group) => [group, Array(count).fill(0)]));
  for (const session of sessions(data)) {
    const n = weeks.findIndex((w) => w.start === mondayOf(session.day));
    if (n < 0) continue;
    counts[session.group][n] += 1;
    weeks[n].total += 1;
  }
  const sports = Object.entries(counts).map(([group, perWeek]) => ({ group, perWeek,
    total: perWeek.reduce((a, b) => a + b, 0) })).filter((s) => s.total > 0);
  // Snittet regnes av hele uker, så uka som pågår, ikke trekker det ned.
  const whole = weeks.filter((w) => w.known && !w.current);
  const average = whole.length ? whole.reduce((sum, w) => sum + w.total, 0) / whole.length : null;
  return { weeks, sports, average, whole: whole.length };
}

// --- Én økt ---

// Noen felter heter noe annet i øktlisten enn i øktdetaljene.
const ALIAS = { trainingEffect: "aerobicTrainingEffect", averagePower: "avgPower",
  normalizedPower: "normPower", averageRunCadence: "averageRunningCadenceInStepsPerMinute",
  strideLength: "avgStrideLength", groundContactTime: "avgGroundContactTime",
  verticalOscillation: "avgVerticalOscillation", verticalRatio: "avgVerticalRatio" };

export function sessionDetail(data, id) {
  const session = sessions(data).find((s) => s.id === id);
  if (!session) return null;
  const { raw } = session;
  const detail = data.activityDetails?.[id] ?? null;
  const get = (key) => orNull(detail?.summary?.[key] ?? raw[key] ?? raw[ALIAS[key]]);
  const zones = (prefix, limits) => {
    const seconds = [1, 2, 3, 4, 5].map((n) => orNull(raw[`${prefix}_${n}`]));
    const total = seconds.reduce((sum, s) => sum + (s ?? 0), 0);
    return total > 0 ? seconds.map((s, i) => ({ number: i + 1, seconds: s ?? 0, share: (s ?? 0) / total,
      // limits[i] er pulsen der sone i + 1 starter. Kontrollert mot soneoppsettet fra Garmin.
      from: orNull(limits?.[i]), to: i < 4 && isNumber(limits?.[i + 1]) ? limits[i + 1] - 1 : null })) : null;
  };
  const rpe = get("directWorkoutRpe");
  const result = {
    session, detail, get,
    pulseZones: zones("hrTimeInZone", detail?.hrZoneHighBoundary),
    powerZones: zones("powerTimeInZone"),
    rpe: rpe ? rpe / 10 : null, // Garmin lagrer 0-10 ganget med ti
    feel: get("directWorkoutFeel"),
    laps: detail?.laps ?? [],
    sets: readSets(detail?.sets ?? []),
    climbs: (detail?.climbs ?? []).filter((c) => c.split_type === "climb_active"),
    curve: detail?.curve ?? null,
  };
  return { ...result, missing: missing(result) };
}

const exercise = (category) => [category].flat()
  .find((c) => typeof c === "string" && c.toLowerCase() !== "unknown") ?? null;

// Slår sammen hvert arbeidssett med pausen etter
function readSets(rows) {
  const sets = [];
  for (const row of rows) {
    if (row.set_type === "active") {
      sets.push({ seconds: orNull(row.duration), rest: null, reps: positive(row.repetitions),
        weight: positive(row.weight), exercise: exercise(row.category) });
    } else if (sets.length && row.set_type === "rest") {
      sets.at(-1).rest = (sets.at(-1).rest ?? 0) + (row.duration ?? 0);
    }
  }
  return sets;
}

// Viktige ting som mangler, avhengig av idretten
function missing({ session, detail, get, pulseZones, curve, sets, climbs }) {
  const list = [];
  const { group } = session;
  if (!detail?.summary && !detail?.file) {
    list.push("Øktdetaljene er ikke hentet ennå. De kommer med neste vellykkede henting.");
  } else if (detail.file === "mangler") {
    list.push("Garmin har ingen øktfil, så pulskurve, runder og sett finnes ikke.");
  } else if (detail.file === "uleselig") {
    list.push("Øktfilen kunne ikke leses, så pulskurve, runder og sett mangler.");
  }
  const hasFile = detail?.file === "ok";
  if (get("averageHR") === null) list.push("Puls er ikke registrert.");
  else {
    if (!pulseZones) list.push("Tid i pulssoner mangler.");
    if (hasFile && !curve?.heartRate) list.push("Pulskurven mangler.");
  }
  if (session.load === null) list.push("Garmin har ikke regnet ut belastning.");
  if (GRUPPER[group].distanse && session.meters === null) list.push("Distanse mangler.");
  if (group === "sykling" && !get("averagePower")) list.push("Watt mangler. Det krever en wattmåler på sykkelen.");
  if (group === "styrke" && hasFile) {
    if (!sets.length) list.push("Ingen sett er registrert.");
    else {
      const lacks = [["exercise", "øvelser"], ["reps", "repetisjoner"], ["weight", "vekt"]]
        .filter(([key]) => sets.every((s) => s[key] === null)).map(([, name]) => name);
      if (lacks.length) {
        list.push(`Settene mangler ${new Intl.ListFormat("nb", { type: "conjunction" }).format(lacks)}.`);
      }
    }
  }
  if (group === "klatring" && hasFile && !climbs.length) list.push("Enkeltklatringer er ikke registrert.");
  return list;
}
