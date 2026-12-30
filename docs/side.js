// Opplåsing og visning. All tekst settes med textContent, aldri som HTML.
import { analyse, BELASTNING, FORM, history, osloText, REGLER } from "./beregn.js";
import { importPassphrase, lasOpp } from "./las_opp.js";

const DATA_URL = "https://raw.githubusercontent.com/mariuskro123/Garmin-Dashboard/data/garmin.json";
const HENT_URL = "https://github.com/mariuskro123/Garmin-Dashboard/actions/workflows/hent-data.yml";
const $ = (id) => document.getElementById(id);
let passphraseKey = null; // ligger bare i minnet og forsvinner når siden lukkes
let lastLoad = 0;

class Melding extends Error {} // feil med en tekst som kan vises

// --- Tall og tekst ---

const number = (value, digits = 0) => new Intl.NumberFormat("nb-NO",
  { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
function hours(seconds) {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)} t ${minutes % 60} min`;
}
function shortHours(seconds) {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}
const klokke = (text) => text.slice(11, 16).replace(":", ".");
const date = (day, options) => new Intl.DateTimeFormat("nb-NO", { timeZone: "UTC", ...options })
  .format(new Date(day));

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}
const STATUS = ["bra", "obs", "darlig"];
const status = (level, text) => el("span", `status ${STATUS[level] ?? ""}`, text);

// --- Delene av siden ---

function warning(title, ...text) {
  return el("section", "kort varsel", el("strong", "", title), ...text);
}

function warnings({ state }) {
  const link = (text) => Object.assign(el("a", "", text), { href: HENT_URL, rel: "noreferrer" });
  if (state.age > 1) {
    return [warning(`Dataene er ${state.age} dager gamle`,
      "Den daglige hentingen har stoppet. ", link("Se hva som er galt i GitHub"), ".")];
  }
  if (state.nightOk) return [];
  if (state.age === 1) {
    return [warning("Siste natt mangler",
      "Dagens data er ikke hentet ennå. Det skjer vanligvis litt etter kl. 08.17.")];
  }
  return [warning("Siste natt mangler",
    "Klokka var trolig ikke synkronisert da dataene ble hentet, eller den ble ikke brukt i natt. "
    + "Synkroniser klokka, og ", link("start hentingen på nytt"), ".")];
}

function tile(title, value, unit, state, ...notes) {
  return el("section", "kort flis", el("h2", "", title),
    el("p", "tall", value, unit ? el("small", "", ` ${unit}`) : null), state,
    ...notes.map(([text, big]) => el("p", `svak${big ? " bare-stor" : ""}`, text)));
}

const plain = (text) => [text];
const onlyBig = (text) => [text, true]; // vises bare på store skjermer

function hrvText({ hrv }) {
  if (hrv.value === null) return "For få netter";
  if (hrv.side === null) return "Normalnivå mangler";
  if (hrv.veryHigh) return "Uvanlig høy";
  return hrv.side < 0 ? "Lavere enn normalt" : hrv.side > 0 ? "Litt over normalt" : "Som normalt";
}
const hrvLevel = ({ hrv }) => (hrv.side === null ? null : hrv.side < 0 || hrv.veryHigh ? 1 : 0);

function tiles({ body, form, sleep, train, load, state }) {
  const known = state.nightOk && form.state;
  const formTile = known
    ? tile("Dagsform", FORM[form.state].title, "", status(form.level, FORM[form.state].text),
      plain("Eget anslag."), onlyBig("Bygger på HRV først, så hvilepuls."))
    : tile("Dagsform", "–", "", status(null, state.nightOk ? "For få netter" : "Siste natt mangler"));

  const { hrv } = body;
  const night = hrv.night === null ? "Siste natt mangler." : `I natt: ${number(hrv.night)}.`;
  const hrvTile = tile("HRV, snitt 7 netter", hrv.value === null ? "–" : number(hrv.value),
    hrv.value === null ? "" : "ms", status(hrvLevel(body), hrvText(body)),
    plain((hrv.normal ? `Normalt ${number(hrv.normal.low)}–${number(hrv.normal.high)}. ` : "") + night),
    onlyBig("Målt av Garmin. Både for lav og uvanlig høy kan være et varsel."));

  const usualSleep = sleep.normal ? `Normalt ${shortHours(sleep.normal.middle)}.` : "Normalnivå mangler.";
  const sleepText = sleep.level === 0 && sleep.side > 0 ? "Lengre enn normalt"
    : ["Som normalt", "Kortere enn normalt", "Mye kortere enn normalt"][sleep.level] ?? "For få netter";
  const sleepTile = sleep.value === null
    ? tile("Søvn", "–", "", status(null, "Siste natt mangler"), plain(usualSleep))
    : tile("Søvn", shortHours(sleep.value), "timer", status(sleep.level, sleepText), plain(usualSleep),
      onlyBig((sleep.score === null ? "" : `Søvnscore fra Garmin: ${sleep.score}. `)
        + (sleep.weekAverage === null ? "" : `Snitt siste uke: ${shortHours(sleep.weekAverage)}.`)));

  const amount = { "-1": "lite", 0: "vanlig", 1: "mye" }[train.side] ?? "ukjent";
  const loadTile = load
    ? tile("Belastning", BELASTNING[load].title, "",
      status(BELASTNING[load].level, BELASTNING[load].text), plain(`Trening siste 7 dager: ${amount}.`),
      onlyBig("Eget anslag. Høy bare når både treningen og kroppen tilsier det."))
    : tile("Belastning", "–", "", status(null, "For lite data"), plain(`Trening siste 7 dager: ${amount}.`));
  return el("div", "fliser", formTile, hrvTile, sleepTile, loadTile);
}

function adviceCard({ advice }) {
  const list = (title, items) => (items.length
    ? [el("h4", "", title), el("ul", "", ...items.map((text) => el("li", "", text)))] : []);
  return el("section", "kort rad anbefaling", el("h2", "", "Anbefaling for i dag"),
    el("h3", "", advice.title), el("p", "", advice.text),
    ...list("Hvorfor", advice.reasons), ...list("Usikkerhet", advice.doubts),
    el("p", "svak", { god: "Datagrunnlag: godt. ", begrenset: "Datagrunnlag: begrenset. ",
      lav: "Datagrunnlag: for lite. ", ingen: "" }[advice.sure]
      + "Rådet er et eget anslag. Kjenner du deg syk eller har vondt, gjelder det foran tallene."));
}

// En linjal der det grå feltet er normalområdet og prikken er dagens verdi.
function ruler(value, low, high) {
  const width = high - low;
  const [from, to] = [low - width, high + width];
  const at = (x) => `${Math.min(98, Math.max(2, ((x - from) / (to - from)) * 100))}%`;
  const node = el("div", "linjal", el("i"));
  node.setAttribute("aria-hidden", "true");
  node.firstChild.style.left = at(low);
  node.firstChild.style.right = `${100 - parseFloat(at(high))}%`;
  if (value !== null) {
    const dot = el("b");
    dot.style.left = at(value);
    node.append(dot);
  }
  return node;
}

function measureRow(name, source, value, normal, format, state, unit = "") {
  return el("div", "maal",
    el("div", "", name, el("div", "svak", source)),
    el("div", "verdi", value === null ? "–" : `${format(value)}${unit}`),
    normal && normal.high > normal.low ? ruler(value, normal.low, normal.high) : el("div"),
    el("div", "", state, normal
      ? el("div", "svak", `Normalt ${format(normal.low)}–${format(normal.high)}${unit}`) : null));
}

function numbersCard({ body, sleep, train, battery }) {
  const { hrv, hvilepuls } = body;
  const nights = (signal) => `Snitt av ${signal.nights} netter, Garmin`;
  const pulseText = hvilepuls.value === null || hvilepuls.side === null ? "For få netter"
    : ["Lavere enn normalt", "Innenfor normalt", "Høyere enn normalt"][hvilepuls.side + 1];
  const week = ({ side }) => status(side === null ? null : side > 0 ? 1 : 0,
    side === null ? "For få uker" : ["Mindre enn vanlig", "Som vanlig", "Mer enn vanlig"][side + 1]);
  const minutes = (value) => shortHours(value * 60);
  return el("section", "kort rad bred", el("h2", "", "Tallene bak"),
    measureRow("HRV", nights(hrv), hrv.value, hrv.normal, number, status(hrvLevel(body), hrvText(body)), " ms"),
    measureRow("Hvilepuls", nights(hvilepuls), hvilepuls.value, hvilepuls.normal, (v) => number(v, 1),
      status(hvilepuls.side === null ? null : hvilepuls.side > 0 ? 1 : 0, pulseText), " slag"),
    measureRow("Søvn", "Siste natt, Garmin", sleep.value, sleep.normal, shortHours,
      status(sleep.level, sleep.value === null ? "Mangler" : sleep.side < 0 ? "Kortere enn normalt"
        : sleep.side > 0 ? "Lengre enn normalt" : "Innenfor normalt")),
    measureRow("Sykling, padel, annet", "Garmin-belastning, 7 dager", train.pulse.value, train.pulse.normal,
      number, week(train.pulse)),
    measureRow("Styrke og klatring", "Timer, 7 dager", train.muscle.value, train.muscle.normal, minutes,
      week(train.muscle)),
    measureRow("Body Battery", "Høyest i dag, Garmin", battery, null, number,
      status(null, battery === null ? "Mangler" : "Bare til informasjon")),
    el("p", "svak", `Grått felt er normalområdet ditt. HRV og hvilepuls sammenlignes med de ${REGLER.normalDager} `
      + `dagene før, og trening med ukene dine de siste ${train.weeks} ukene. Prikken er verdien nå.`));
}

// Lar deg vurdere om reglene slår ut passe ofte. Regnes ut i nettleseren.
function historyCard(data) {
  const node = el("details", "kort rad full", el("summary", "", "Slik ville reglene slått ut tidligere"));
  node.addEventListener("toggle", () => {
    if (node.children.length > 1) return;
    const { dager, belastning, form, raad } = history(data);
    if (!dager) {
      node.append(el("p", "", "Det er ikke nok historikk ennå."));
      return;
    }
    const list = (title, names, counts) => el("div", "", el("h3", "", title), el("ul", "",
      ...Object.entries(names).map(([key, name]) => el("li", "",
        `${name}: ${counts[key] ?? 0} dager (${number(((counts[key] ?? 0) / dager) * 100)} %)`))));
    const names = (texts, field) => Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v[field]]));
    node.append(el("p", "svak", `Regnet for ${dager} dager med nok data, slik det ville sett ut om morgenen.`),
      el("div", "historikk", list("Belastning", names(BELASTNING, "title"), belastning),
        list("Dagsform", names(FORM, "text"), form),
        list("Råd", { hard: "Hard økt", vanlig: "Vanlig økt", rolig: "Rolig", hvile: "Hvile",
          usikker: "For lite data" }, raad)));
  });
  return node;
}

function weekCard({ train }) {
  const top = Math.max(...train.week.map((s) => s.load ?? 0), 1);
  const rows = train.week.map((s) => {
    const bar = el("div", "stolpe");
    if (s.load !== null) bar.append(el("i"));
    if (s.load !== null) bar.firstChild.style.width = `${(s.load / top) * 100}%`;
    return el("div", "okt",
      el("span", "svak", date(s.day, { weekday: "short", day: "numeric", month: "short" })),
      el("span", "", s.name), el("span", "svak", s.minutes === null ? "–" : `${number(s.minutes)} min`),
      bar, el("span", "", s.load === null ? "Mangler tall" : number(s.load),
        s.muscle && s.load !== null ? el("span", "svak", " trolig for lavt") : null));
  });
  return el("section", "kort rad full", el("h2", "", "Belastning per økt, siste 7 dager"),
    ...(rows.length ? rows : [el("p", "", "Ingen økter registrert.")]));
}

function render(data, isDemo) {
  const result = analyse(data);
  const { state, unknown } = result;
  const today = date(state.today, { weekday: "long", day: "numeric", month: "long" });
  $("dato").textContent = today.replace(/^./, (c) => c.toUpperCase());
  const when = state.age === 0 ? "i dag" : state.age === 1 ? "i går"
    : date(state.fetched.slice(0, 10), { day: "numeric", month: "long" });
  $("oppdatert").textContent = `Oppdatert ${when} kl. ${klokke(state.fetched)}`;
  $("demo").hidden = !isDemo;
  $("laas").textContent = isDemo ? "Avslutt demo" : "Lås";
  $("innhold").replaceChildren(...warnings(result), tiles(result), adviceCard(result),
    numbersCard(result), weekCard(result), historyCard(data));
  $("bunn").replaceChildren(
    el("p", "", "Dagsform, belastning, normalområder og anbefaling er egne anslag, ikke Garmin-tall og ikke medisinske råd. "
      + "Belastning per økt er Garmins tall og bygger på puls."),
    ...(unknown.length ? [el("p", "", `Ukjent idrett: ${unknown.join(", ")}. Øktene teller med i `
      + "belastningen, men ikke som styrke eller klatring.")] : []));
  $("las").hidden = true;
  $("app").hidden = false;
}

// --- Henting og opplåsing ---

async function load() {
  let box;
  try {
    const answer = await fetch(DATA_URL, { cache: "no-cache", credentials: "omit" });
    if (!answer.ok) throw new Melding(`Fant ikke datafilen (HTTP ${answer.status}).`);
    box = await answer.json();
  } catch (error) {
    if (error instanceof Melding) throw error;
    throw new Melding("Klarte ikke å hente datafilen. Sjekk nettet og prøv igjen.");
  }
  let data;
  try {
    data = await lasOpp(box, passphraseKey);
  } catch (error) {
    throw new Melding(error.name === "OperationError"
      ? "Feil passordfrase. Sjekk stavemåten og mellomrommene."
      : "Datafilen er skadet eller i et ukjent format.");
  }
  if (data.version !== 1) throw new Melding("Datafilen har en ny versjon. Siden må oppdateres.");
  lastLoad = Date.now();
  render(data, false);
}

async function unlock(event) {
  event.preventDefault();
  const field = $("frase");
  $("apne").disabled = true;
  $("apne").textContent = "Låser opp …";
  $("melding").textContent = "";
  try {
    if (!globalThis.crypto?.subtle || !globalThis.DecompressionStream) {
      throw new Melding("Nettleseren er for gammel til å låse opp dataene. Oppdater den.");
    }
    passphraseKey = await importPassphrase(field.value);
    await load();
    field.value = "";
  } catch (error) {
    passphraseKey = null;
    $("melding").textContent = error instanceof Melding ? error.message
      : `Noe gikk galt da siden skulle vises (${error.name}). Dataene er urørt.`;
  } finally {
    $("apne").disabled = false;
    $("apne").textContent = "Lås opp";
  }
}

// Står siden åpen over natten, hentes nye data når du kommer tilbake til den.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !passphraseKey) return;
  const newDay = osloText(new Date()).slice(0, 10) !== osloText(new Date(lastLoad)).slice(0, 10);
  if (newDay || Date.now() - lastLoad > 30 * 60_000) {
    load().catch((error) => {
      $("oppdatert").textContent = error instanceof Melding ? error.message : "Oppdateringen feilet.";
    });
  }
});

$("skjema").addEventListener("submit", unlock);
$("vis").addEventListener("change", (e) => { $("frase").type = e.target.checked ? "text" : "password"; });
$("laas").addEventListener("click", () => { location.href = location.pathname; });

const demo = new URLSearchParams(location.search).get("demo");
if (demo === null) $("las").hidden = false;
else {
  const { demoData } = await import("./demo.js");
  render(demoData(demo || "normal"), true);
}
