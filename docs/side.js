// Opplåsing og visning. All tekst settes med textContent, aldri som HTML.
import { analyse, formText, osloText, REGLER } from "./beregn.js";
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

function tiles({ form, sleep, load, state }) {
  const missing = state.nightOk ? "For få målinger" : "Siste natt mangler";
  const formTile = form.score === null
    ? tile("Dagsform", "–", "", status(null, missing))
    : tile("Dagsform", number(form.score), "/ 100",
      status(form.level, formText(form).replace(/^./, (c) => c.toUpperCase())),
      ["Eget anslag. 50 er normalt."],
      ["Bygger på HRV, hvilepuls og Body Battery.", true]);

  const usualSleep = sleep.normal ? `Normalt ${shortHours(sleep.normal.middle)}.` : "Normalnivå mangler.";
  const sleepTile = sleep.value === null
    ? tile("Søvn", "–", "", status(null, "Siste natt mangler"), [usualSleep])
    : tile("Søvn", shortHours(sleep.value), "timer",
      status(sleep.level, ["Som normalt", "Kortere enn normalt", "Mye kortere enn normalt"][sleep.level]
        ?? "For få målinger"), [usualSleep],
      [(sleep.score === null ? "" : `Søvnscore fra Garmin: ${sleep.score}. `)
        + (sleep.weekAverage === null ? "" : `Snitt siste uke: ${shortHours(sleep.weekAverage)}.`), true]);
  if (sleep.value !== null && sleep.level === 0 && sleep.side > 0) {
    sleepTile.querySelector(".status").textContent = "Lengre enn normalt";
  }

  const loadText = load.level === null ? "For få økter"
    : load.ratio >= REGLER.belastningMyeHoyere ? "Mye høyere enn normalt"
      : load.ratio >= REGLER.belastningHoy ? "Høyere enn normalt"
        : load.moreMuscle ? "Mer styrke og klatring"
          : load.ratio < REGLER.belastningLav ? "Lavere enn normalt" : "Som normalt";
  const loadTile = tile("Belastning", load.count ? number(load.value) : "0", "/ 7 dager",
    status(load.level, loadText),
    [load.level === null ? "Normalnivå mangler." : `Vanlig uke: ${number(load.usual)}.`],
    [load.muscleCount ? "Trolig for lavt, fordi puls fanger dårlig opp styrke og klatring."
      : "Summen av Garmins belastningstall per økt.", true]);
  return el("div", "fliser", formTile, sleepTile, loadTile);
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

function measureRow(name, source, m, format) {
  const { value, normal, side, better, deviation } = m;
  const level = deviation === null ? null : deviation < -2 ? 2 : deviation < -1 ? 1 : 0;
  const text = value === null ? "Mangler" : !normal ? "For få målinger"
    : side === 0 ? "Innenfor normalt" : side > 0 ? "Høyere enn normalt" : "Lavere enn normalt";
  return el("div", "maal",
    el("div", "", name, el("div", "svak", source)),
    el("div", "verdi", value === null ? "–" : format(value)),
    normal ? ruler(value, normal.low, normal.high) : el("div"),
    el("div", "", status(level, text),
      normal ? el("div", "svak", `Normalt ${range(normal, format)}`) : null));
}
function range(normal, format) {
  const [low, high] = [format(normal.low), format(normal.high)];
  const unit = / (ms|slag)$/.exec(high)?.[0] ?? "";
  return `${low.slice(0, low.length - unit.length)}–${high}`;
}

function numbersCard({ measures, load }) {
  const rows = [
    measureRow("HRV i natt", "Målt av Garmin", measures.hrv, (v) => `${number(v)} ms`),
    measureRow("Hvilepuls", "Målt av Garmin", measures.hvilepuls, (v) => `${number(v)} slag`),
    measureRow("Body Battery", "Høyest i dag, Garmin", measures.bodyBattery, (v) => number(v)),
    measureRow("Søvn", "Målt av Garmin", measures.sovn, shortHours),
  ];
  if (load.ratio !== null) {
    const level = load.ratio >= REGLER.belastningMyeHoyere ? 2 : load.ratio >= REGLER.belastningHoy ? 1 : 0;
    rows.push(el("div", "maal",
      el("div", "", "Belastning", el("div", "svak", "Mot vanlig uke, anslag")),
      el("div", "verdi", `${number(load.ratio * 100)} %`),
      ruler(load.ratio, REGLER.belastningLav, REGLER.belastningHoy),
      el("div", "", status(level, level ? "Høyere enn normalt"
        : load.ratio < REGLER.belastningLav ? "Lavere enn normalt" : "Innenfor normalt"),
      el("div", "svak", "Normalt 80–130 %"))));
  }
  if (load.longEnough && (load.muscleMinutes || load.muscleUsual)) {
    rows.push(el("div", "maal",
      el("div", "", "Styrke og klatring", el("div", "svak", "Tid siste 7 dager")),
      el("div", "verdi", hours(load.muscleMinutes * 60)), el("div"),
      el("div", "", status(load.moreMuscle ? 1 : 0, load.moreMuscle ? "Klart mer enn vanlig" : "Ikke mer enn vanlig"),
        el("div", "svak", `Vanlig uke ${hours(load.muscleUsual * 60)}`))));
  }
  return el("section", "kort rad bred", el("h2", "", "Tallene bak"), ...rows,
    el("p", "svak", `Grått felt er normalområdet ditt, regnet ut fra de siste ${REGLER.normalDager} dagene. `
      + "Prikken er verdien nå."));
}

function weekCard({ load }) {
  const top = Math.max(...load.week.map((s) => s.load ?? 0), 1);
  const rows = load.week.map((s) => {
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
    numbersCard(result), weekCard(result));
  $("bunn").replaceChildren(
    el("p", "", "Dagsform, normalområder og anbefaling er egne anslag, ikke Garmin-tall og ikke medisinske råd. "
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
