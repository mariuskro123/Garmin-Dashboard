// Opplåsing, bytte av side og visningen av «I dag». «Trening» ligger i trening_side.js,
// og «Restitusjon» i helse_side.js.
import { analyse, BELASTNING, FORM, history, osloText, REGLER } from "./beregn.js";
import { bar, date, el, hrvLevel, hrvText, klokke, number, onlyBig, plain, pulseLevel, pulseText, shortHours,
  sleepText, status, tile, warnings } from "./felles.js";
import { restitusjonSide } from "./helse_side.js";
import { importPassphrase, lasOpp } from "./las_opp.js";
import { treningSide } from "./trening_side.js";

const DATA_URL = "https://raw.githubusercontent.com/mariuskro123/Garmin-Dashboard/data/garmin.json";
const $ = (id) => document.getElementById(id);
let passphraseKey = null; // ligger bare i minnet og forsvinner når siden lukkes
let lastLoad = 0;

class Melding extends Error {} // feil med en tekst som kan vises

// --- Delene av siden ---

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
  const sleepTile = sleep.value === null
    ? tile("Søvn", "–", "", status(null, "Siste natt mangler"), plain(usualSleep))
    : tile("Søvn", shortHours(sleep.value), "timer", status(sleep.level, sleepText(sleep)), plain(usualSleep),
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
  const week = ({ side }) => status(side === null ? null : side > 0 ? 1 : 0,
    side === null ? "For få uker" : ["Mindre enn vanlig", "Som vanlig", "Mer enn vanlig"][side + 1]);
  const minutes = (value) => shortHours(value * 60);
  return el("section", "kort rad bred", el("h2", "", "Tallene bak"),
    measureRow("HRV", nights(hrv), hrv.value, hrv.normal, number, status(hrvLevel(body), hrvText(body)), " ms"),
    measureRow("Hvilepuls", nights(hvilepuls), hvilepuls.value, hvilepuls.normal, (v) => number(v, 1),
      status(pulseLevel(body), pulseText(body)), " slag"),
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
    return el("div", "okt",
      el("span", "svak", date(s.day, { weekday: "short", day: "numeric", month: "short" })),
      el("span", "", s.name), el("span", "svak", s.minutes === null ? "–" : `${number(s.minutes)} min`),
      s.load === null ? el("div") : bar(s.load / top), el("span", "", s.load === null ? "Mangler tall" : number(s.load),
        s.muscle && s.load !== null ? el("span", "svak", " trolig for lavt") : null));
  });
  return el("section", "kort rad full", el("h2", "", "Belastning per økt, siste 7 dager"),
    ...(rows.length ? rows : [el("p", "", "Ingen økter registrert.")]));
}

function renderToday(data) {
  const result = analyse(data);
  const { unknown } = result;
  $("innhold").replaceChildren(...warnings(result), tiles(result), adviceCard(result),
    numbersCard(result), weekCard(result), historyCard(data));
  $("bunn").replaceChildren(
    el("p", "", "Dagsform, belastning, normalområder og anbefaling er egne anslag, ikke Garmin-tall og ikke medisinske råd. "
      + "Belastning per økt er Garmins tall og bygger på puls."),
    ...(unknown.length ? [el("p", "", `Ukjent idrett: ${unknown.join(", ")}. Øktene teller med i `
      + "belastningen, men ikke som styrke eller klatring.")] : []));
}

// --- Bytte av side ---
// Adressen etter # styrer hva som vises. Siden lastes aldri på nytt, så frasen trengs bare én gang.

const PAGES = {
  idag: { title: "I dag", draw: renderToday },
  trening: { title: "Trening", draw: (data, content, footer, id) => treningSide(data, id, content, footer) },
  restitusjon: { title: "Restitusjon", draw: restitusjonSide },
};
let current = null; // dataene som vises nå
let shown = null; // forrige adresse

function show() {
  if (!current) return;
  const route = location.hash.slice(1);
  const [name, id] = route.split("/");
  const page = PAGES[name] ? name : "idag";
  const sameRoute = route === shown;
  const fromSession = /^trening\/./.test(shown ?? "");
  const now = osloText(new Date()).slice(0, 10);
  document.title = PAGES[page].draw(current, $("innhold"), $("bunn"), id) ?? PAGES[page].title;
  $("tittel").textContent = PAGES[page].title;
  $("dato").textContent = date(now, { weekday: "long", day: "numeric", month: "long" })
    .replace(/^./, (c) => c.toUpperCase());
  $("dato").hidden = page === "trening";
  for (const link of document.querySelectorAll("#meny a")) {
    if (link.hash === `#${page}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (!sameRoute) {
    if (shown !== null) $("tittel").focus({ preventScroll: true });
    // Tilbake fra en økt: gå til samme sted i øktloggen.
    scrollTo(0, route === "trening" && fromSession ? lastListScroll : 0);
  }
  shown = route;
}

// Nettleseren kan flytte siden før hashchange kommer, så stedet i loggen huskes fortløpende.
let lastListScroll = 0;
addEventListener("scroll", () => {
  if (shown === "trening" && location.hash === "#trening") lastListScroll = scrollY;
}, { passive: true });
addEventListener("hashchange", show);

function render(data, isDemo) {
  current = data;
  const fetched = osloText(new Date(data.fetchedAt));
  const today = osloText(new Date()).slice(0, 10);
  const age = Math.round((Date.parse(today) - Date.parse(fetched.slice(0, 10))) / 86_400_000);
  const when = age === 0 ? "i dag" : age === 1 ? "i går"
    : date(fetched.slice(0, 10), { day: "numeric", month: "long" });
  $("oppdatert").textContent = `Oppdatert ${when} kl. ${klokke(fetched)}`;
  $("demo").hidden = !isDemo;
  $("laas").textContent = isDemo ? "Avslutt demo" : "Lås";
  $("las").hidden = true;
  $("app").hidden = false;
  show();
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
