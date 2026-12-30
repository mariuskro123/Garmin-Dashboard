// Visningen av «Trening»: økter per uke, øktlogg og én åpnet økt.
import { osloText } from "./beregn.js";
import { bar, date, el, hours, klokke, number, shortHours } from "./felles.js";
import { clockText, lineChart } from "./graf.js";
import { GRUPPER, isNumber, mondayOf, pretty, sessionDetail, sessions, UKER, weeklyCounts, weekNumber } from "./trening.js";

const UKER_I_LOGGEN = 4; // så mange uker vises før «Vis eldre»
let filter = "alle"; // valgene huskes når du åpner en økt og går tilbake
let visible = UKER_I_LOGGEN;

const km = (meters, digits = 1) => `${number(meters / 1000, digits)} km`;
const pace = (speed) => clockText(1000 / speed);
const kmh = (speed) => number(speed * 3.6, 1);
const dayText = (day) => date(day, { weekday: "short", day: "numeric", month: "short" });

function button(text, className, onClick) {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

// Fyller siden og gir navnet på det som vises, tilbake
export function treningSide(data, id, content, footer) {
  if (id) {
    const result = sessionDetail(data, id);
    if (result) {
      content.replaceChildren(...sessionView(result));
      footer.replaceChildren(el("p", "", "Alle tall er målt eller regnet ut av Garmin. "
        + "Belastning og treningseffekt er Garmins anslag og bygger på puls."));
      return result.session.type;
    }
  }
  content.replaceChildren(
    ...(id ? [el("section", "kort varsel", el("strong", "", "Fant ikke økten"),
      "Den kan være slettet hos Garmin.")] : []),
    ...listView(data));
  footer.replaceChildren(el("p", "", "Ukene går fra mandag til søndag. Sykling omfatter all sykling, og «Annet» er alt som ikke er en av de fem idrettene."));
  return "Trening";
}

const oktText = (n) => `${n} ${n === 1 ? "økt" : "økter"}`;

function listView(data) {
  const counts = weeklyCounts(data);
  return [countCard(counts), logCard(data, counts)];
}

// --- Økter per uke ---

function countCard({ weeks, sports, average, whole }) {
  const card = el("section", "kort rad antall", el("h2", "", "Økter per uke"));
  if (!sports.length) {
    card.append(el("p", "", `Ingen økter de siste ${UKER} ukene.`));
    return card;
  }
  const cell = (n, week, className = "") => {
    const node = el("td", className, week.known ? String(n || "–") : "?");
    if (week.known && n && !className) node.classList.add(`n${Math.min(n, 4)}`);
    return node;
  };
  const row = (name, numbers, sum, className) => el("tr", "",
    Object.assign(el("th", "", name), { scope: "row" }), ...numbers.map((n, i) => cell(n, weeks[i], className)),
    el("td", "sum", String(sum)));
  const head = (text) => Object.assign(el("th", "", text), { scope: "col" });
  const now = weeks.at(-1);
  card.append(
    el("p", "tall", String(now.total), el("small", "", ` ${now.total === 1 ? "økt" : "økter"} denne uka hittil`)),
    average === null ? el("p", "svak", "For kort historikk til å regne et snitt.")
      : el("p", "svak", `Snitt de ${whole} ukene før: ${number(average, 1)} per uke`),
    el("table", "", el("thead", "", el("tr", "", head("Uke"), ...weeks.map((w) => head(String(w.number))), head("Sum"))),
      el("tbody", "", ...sports.map((s) => row(GRUPPER[s.group].navn, s.perWeek, s.total))),
      el("tfoot", "", row("Alle", weeks.map((w) => w.total), weeks.reduce((sum, w) => sum + w.total, 0), "sum"))),
    el("p", "svak", `Viser de siste ${UKER} ukene. Idretter uten økter i perioden er skjult.`
      + (weeks.some((w) => !w.known) ? " Spørsmålstegn betyr at data mangler." : "")));
  return card;
}

function table(heads, rows, label) {
  const holder = el("div", "tabell", el("table", "",
    el("thead", "", el("tr", "", ...heads.map((h) => Object.assign(el("th", "", h), { scope: "col" })))),
    el("tbody", "", ...rows.map((row) => el("tr", "", ...row.map((cell) => el("td", "", cell)))))));
  holder.tabIndex = 0; // så den kan rulles sidelengs med tastaturet
  holder.setAttribute("role", "region");
  holder.setAttribute("aria-label", label);
  return holder;
}

// --- Øktlogg ---

function logCard(data, { sports }) {
  const all = sessions(data);
  // Samme utvalg som i oversikten. Eldre økter i andre idretter finnes fortsatt under «Alle».
  const choices = [["alle", "Alle"], ...sports.map((s) => [s.group, GRUPPER[s.group].navn])];
  if (!choices.some(([key]) => key === filter)) filter = "alle";
  const chips = el("div", "valg");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Velg idrett");
  const list = el("div", "logg");
  const more = button("Vis eldre", "", () => { visible += UKER_I_LOGGEN; draw(); });
  const current = mondayOf(osloText(new Date(data.fetchedAt)).slice(0, 10));

  function draw() {
    chips.replaceChildren(...choices.map(([key, name]) => {
      const node = button(name, "", () => {
        filter = key;
        visible = UKER_I_LOGGEN;
        draw();
        chips.querySelector("[aria-pressed=true]").focus();
      });
      node.setAttribute("aria-pressed", String(filter === key));
      return node;
    }));
    const weeks = new Map();
    for (const s of all.filter((x) => filter === "alle" || x.group === filter)) {
      const monday = mondayOf(s.day);
      weeks.set(monday, [...(weeks.get(monday) ?? []), s]);
    }
    list.replaceChildren(...[...weeks].slice(0, visible).flatMap(([monday, rows]) => [
      el("h3", "", monday === current ? "Denne uka" : `Uke ${weekNumber(monday)}`,
        el("span", "svak", ` ${oktText(rows.length)}`)), ...rows.map(logRow)]));
    if (!weeks.size) list.append(el("p", "tomt", "Ingen økter registrert."));
    more.hidden = weeks.size <= visible;
  }
  draw();
  return el("section", "kort rad loggkort", el("h2", "", "Øktlogg"), chips, list, more);
}

function logRow(s) {
  const cell = (value, unit, name) => el("span", `celle ${name}`,
    unit ? el("small", "", `${unit} `) : null, value);
  const row = el("a", "loggrad",
    el("span", "naar svak", `${dayText(s.day)} kl. ${klokke(s.start)}`),
    el("span", "hva", s.type, s.name ? el("small", "", s.name) : null),
    cell(s.meters === null ? "" : km(s.meters), "", "distanse"),
    cell(s.seconds === null ? "–" : hours(s.seconds), "", "tid"),
    cell(s.pulse === null ? "–" : number(s.pulse), "Puls", "puls"),
    cell(s.load === null ? "–" : number(s.load), "Belastning", "last"));
  row.href = `#trening/${s.id}`;
  return row;
}

// --- Én økt ---

const FEEL = [[12, "Svært svak"], [37, "Svak"], [62, "Normal"], [87, "Sterk"], [100, "Svært sterk"]];
const EFFEKT = { RECOVERY: "Restitusjon", AEROBIC_BASE: "Grunntrening", TEMPO: "Tempo",
  LACTATE_THRESHOLD: "Terskel", VO2MAX: "VO2 max", ANAEROBIC_CAPACITY: "Anaerob kapasitet", SPEED: "Fart" };

function sessionView(result) {
  const { session: s, missing } = result;
  const back = el("a", "tilbake", "‹ Øktlogg");
  back.href = "#trening";
  const when = date(s.day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const top = el("div", "rad full okttopp", back, el("h2", "", s.type),
    el("p", "", s.name ? el("strong", "", s.name) : null,
      el("span", "svak", `${s.name ? " " : ""}${when} kl. ${klokke(s.start)}`)));
  const curves = curveCard(result);
  const side = el("div", `rad side${curves.length ? "" : " full"}`,
    ...zoneCard("Tid i pulssoner", result.pulseZones, "slag"), ownCard(result),
    ...(missing.length ? [el("section", "kort", el("h2", "", "Mangler for denne økten"),
      el("ul", "liste", ...missing.map((text) => el("li", "", text))))] : []),
    ...zoneCard("Tid i wattsoner", result.powerZones, "watt"));
  return [top, keyTiles(result), ...curves, side,
    ...setCard(result), ...climbCard(result), ...lapCard(result), allCard(result)];
}

// De viktigste tallene for idretten, i rekkefølge. Bare de som finnes, vises.
function keyTiles({ session: s, get, sets, climbs }) {
  const speed = get("averageSpeed");
  const tile = (title, value, unit = "", note = "") => el("section", "kort flis", el("h2", "", title),
    el("p", "tall", value, unit ? el("small", "", ` ${unit}`) : null), note ? el("p", "svak", note) : null);
  const ascent = get("elevationGain");
  const muscle = s.group === "styrke" || s.group === "klatring";
  const effect = get("trainingEffect");
  const anaerobic = get("anaerobicTrainingEffect");
  const tiles = el("div", "fliser nokkel",
    s.seconds === null ? null : tile("Tid", shortHours(s.seconds), "timer"),
    s.meters === null ? null : tile("Distanse", number(s.meters / 1000, 1), "km"),
    s.group === "sykling" && speed ? tile("Snittfart", kmh(speed), "km/t") : null,
    s.group === "løping" && speed ? tile("Tempo", pace(speed), "min/km") : null,
    s.meters !== null && ascent !== null ? tile("Høydemeter", number(ascent), "m") : null,
    get("averagePower") ? tile("Snittwatt", number(get("averagePower")), "W") : null,
    sets.length ? tile("Arbeidssett", number(sets.length)) : null,
    climbs.length ? tile("Klatringer", number(climbs.length)) : null,
    s.pulse === null ? null : tile("Snittpuls", number(s.pulse), "slag",
      get("maxHR") ? `Høyest: ${number(get("maxHR"))}` : ""),
    s.load === null ? null : tile("Belastning", number(s.load), "", muscle ? "Fra Garmin. Trolig for lav her." : "Fra Garmin"),
    effect === null ? null : tile("Treningseffekt", number(effect, 1), "av 5",
      anaerobic === null ? "Aerob" : `Aerob. Anaerob: ${number(anaerobic, 1)}`));
  const count = tiles.children.length; // fordeles jevnt på én eller to rader
  tiles.style.setProperty("--kolonner", count > 6 ? Math.ceil(count / 2) : count);
  return tiles;
}

function curveCard({ session, curve }) {
  if (!curve) return [];
  const chart = (title, values, unit, extra = {}) => (values?.some((v) => v !== null)
    ? [lineChart({ title, values, step: curve.step, unit, ...extra })] : []);
  const outdoors = GRUPPER[session.group].distanse;
  const rest = [
    ...(outdoors ? chart("Fart", curve.speed?.map((v) => (v === null ? null : v * 3.6)), "km/t", { digits: 1, height: 150 }) : []),
    ...chart("Watt", curve.power, "W", { height: 150 }),
    ...(outdoors || session.group === "klatring" ? chart("Høyde", curve.altitude, "moh.", { height: 150 }) : []),
  ];
  // Står pulsen alene, får den bruke høyden på store skjermer.
  const alone = !rest.length && matchMedia("(min-width: 1001px)").matches;
  const main = chart("Puls", curve.heartRate, "slag", alone ? { height: 340 } : {});
  if (!main.length && !rest.length) return [];
  return [el("section", "kort rad bred kurver", el("h2", "", "Gjennom økten"), ...main, ...rest,
    el("p", "svak", `Hvert punkt er et snitt over ${curve.step} sekunder. Hull i linjen er pauser eller manglende måling.`))];
}

function zoneCard(title, zones, unit) {
  if (!zones) return [];
  const top = Math.max(...zones.map((z) => z.share));
  const range = (z) => (z.from === null ? "" : z.to === null ? `fra ${z.from}` : `${z.from}–${z.to}`);
  return [el("section", "kort", el("h2", "", title), ...[...zones].reverse().map((z) => el("div", "sone",
    el("span", "", `Sone ${z.number}`, el("small", "", range(z) ? ` ${range(z)} ${unit}` : "")),
    z.share ? bar(z.share / top) : el("span"), el("span", "tid", clockText(z.seconds), el("small", "", ` ${number(z.share * 100)} %`)))))];
}

function ownCard({ rpe, feel, get, detail }) {
  const rows = [];
  if (rpe !== null) rows.push(el("p", "tall", number(rpe), el("small", "", " av 10 i anstrengelse")));
  if (feel !== null) rows.push(el("p", "", `Følelse: ${FEEL.find(([limit]) => feel <= limit)?.[1] ?? "ukjent"}`));
  if (!rows.length) {
    rows.push(el("p", "", detail?.summary ? "Ikke registrert." : "Ikke hentet ennå."),
      el("p", "svak", "På klokka: åpne aktiviteten, velg innstillinger og Egenvurdering, og sett den til Alltid. "
        + "Da spør klokka etter økten. Garmin har ikke dette for alle aktiviteter."));
  }
  const label = EFFEKT[detail?.summary?.trainingEffectLabel];
  return el("section", "kort", el("h2", "", "Din vurdering"), ...rows,
    label ? el("p", "svak", `Garmin kaller økten: ${label}`) : null,
    isNumber(get("differenceBodyBattery"))
      ? el("p", "svak", `Endring i Body Battery: ${number(get("differenceBodyBattery"))}`) : null);
}

// Tabell der kolonner uten innhold utelates
function dataCard(title, rows, columns, note) {
  const used = columns.filter(([, read]) => rows.some((row) => read(row) !== null));
  return [el("section", "kort rad full", el("h2", "", title),
    table(["Nr.", ...used.map(([name]) => name)],
      rows.map((row, i) => [String(i + 1), ...used.map(([, read]) => read(row) ?? "–")]), title),
    note ? el("p", "svak", note) : null)];
}
const when = (value, format) => (isNumber(value) ? format(value) : null);

const OVELSER = { bench_press: "Benkpress", squat: "Knebøy", deadlift: "Markløft", pull_up: "Pullups", row: "Roing",
  shoulder_press: "Skulderpress", curl: "Curl", lunge: "Utfall", plank: "Planke", push_up: "Armhevinger",
  triceps_extension: "Triceps", core: "Kjerne", hip_raise: "Hofteløft", lateral_raise: "Sidehev" };

function setCard({ sets }) {
  if (!sets.length) return [];
  return dataCard("Styrkesett", sets, [
    ["Øvelse", (s) => (s.exercise ? OVELSER[s.exercise] ?? pretty(s.exercise) : null)],
    ["Repetisjoner", (s) => when(s.reps, number)], ["Vekt", (s) => when(s.weight, (v) => `${number(v, 1)} kg`)],
    ["Arbeid", (s) => when(s.seconds, clockText)], ["Pause etter", (s) => when(s.rest, clockText)]]);
}

function climbCard({ climbs }) {
  if (!climbs.length) return [];
  return dataCard("Klatringer", climbs, [["Tid", (c) => when(c.total_timer_time, clockText)],
    ["Høyde", (c) => when(c.total_ascent, (v) => `${number(v)} m`)],
    ["Snittpuls", (c) => when(c.avg_heart_rate, number)], ["Maks puls", (c) => when(c.max_heart_rate, number)],
    ["Fall", (c) => when(c.num_falls, number)]]);
}

function lapCard({ session, laps }) {
  if (laps.length < 2) return [];
  const distance = GRUPPER[session.group].distanse || session.group === "annet";
  return dataCard("Runder", laps, [["Tid", (l) => when(l.total_timer_time, clockText)],
    ["Distanse", (l) => (distance ? when(l.total_distance, (v) => km(v, 2)) : null)],
    session.group === "løping"
      ? ["Tempo", (l) => (l.enhanced_avg_speed ? `${pace(l.enhanced_avg_speed)} /km` : null)]
      : ["Fart", (l) => (distance ? when(l.enhanced_avg_speed, (v) => `${kmh(v)} km/t`) : null)],
    ["Snittpuls", (l) => when(l.avg_heart_rate, number)], ["Maks puls", (l) => when(l.max_heart_rate, number)],
    ["Watt", (l) => when(l.avg_power, number)], ["Stigning", (l) => (distance ? when(l.total_ascent, (v) => `${number(v)} m`) : null)]]);
}

// Resten av tallene fra Garmin. Enhetene er kontrollert mot øktfilene.
const m = (v) => `${number(v)} m`;
const speedText = (v) => `${kmh(v)} km/t`;
const RESTEN = {
  "Tid og distanse": { elapsedDuration: ["Tid med pauser", clockText], movingDuration: ["Tid i bevegelse", clockText],
    distance: ["Distanse", (v) => km(v, 2)], averageSpeed: ["Snittfart", speedText],
    averageMovingSpeed: ["Snittfart i bevegelse", speedText], maxSpeed: ["Høyeste fart", speedText],
    avgGradeAdjustedSpeed: ["Fart justert for stigning", speedText], steps: ["Skritt", number],
    fastestSplit_1000: ["Raskeste 1 km", clockText], fastestSplit_1609: ["Raskeste engelske mil", clockText],
    fastestSplit_5000: ["Raskeste 5 km", clockText], fastestSplit_10000: ["Raskeste 10 km", clockText],
    fastestSplit_40000: ["Raskeste 40 km", clockText] },
  "Høyde": { elevationGain: ["Stigning", m], elevationLoss: ["Nedstigning", m], minElevation: ["Laveste punkt", m],
    maxElevation: ["Høyeste punkt", m], avgElevation: ["Snitthøyde", m] },
  "Puls og energi": { averageHR: ["Snittpuls", number], maxHR: ["Høyeste puls", number], minHR: ["Laveste puls", number],
    recoveryHeartRate: ["Pulsfall etter økten", (v) => `${number(v)} slag`], calories: ["Kalorier", (v) => `${number(v)} kcal`],
    bmrCalories: ["Av dette i hvile", (v) => `${number(v)} kcal`], waterEstimated: ["Anslått væsketap", (v) => `${number(v)} ml`],
    vO2MaxValue: ["VO2 max", number], moderateIntensityMinutes: ["Moderate minutter", number],
    vigorousIntensityMinutes: ["Harde minutter", number], directWorkoutComplianceScore: ["Fulgte økten", (v) => `${number(v)} %`] },
  "Watt og teknikk": { averagePower: ["Snittwatt", number], normalizedPower: ["Normalisert watt", number],
    totalWork: ["Arbeid", (v) => `${number(v)} kcal`],
    maxPower: ["Høyeste watt", number], averageRunCadence: ["Skritt i minuttet", number],
    maxRunCadence: ["Flest skritt i minuttet", number], strideLength: ["Steglengde", (v) => `${number(v)} cm`],
    groundContactTime: ["Bakkekontakt", (v) => `${number(v)} ms`], verticalOscillation: ["Vertikal bevegelse", (v) => `${number(v, 1)} cm`],
    verticalRatio: ["Vertikalt forhold", (v) => `${number(v, 1)} %`] },
};

function allCard({ get, session }) {
  const groups = Object.entries(RESTEN).map(([title, fields]) => {
    const rows = Object.entries(fields).flatMap(([key, [name, format]]) => {
      const value = get(key);
      return value ? [el("div", "", el("dt", "", name), el("dd", "", format(value)))] : [];
    });
    return rows.length ? el("div", "", el("h3", "", title), el("dl", "", ...rows)) : null;
  });
  return el("section", "kort rad full", el("h2", "", "Alle tall"), el("div", "alletall", ...groups),
    (session.group === "padel" || session.group === "styrke") && get("distance")
      ? el("p", "svak", "Distanse og fart er anslått ut fra armbevegelser og er lite nøyaktig her.") : null);
}
