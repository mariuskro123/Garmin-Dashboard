// Visningen av «Restitusjon»: HRV, hvilepuls og søvn på én side.
import { bar, el, hours, hrvLevel, hrvText, number, plain, pulseLevel, pulseText, shortHours, sleepText, status, tile,
  warnings } from "./felles.js";
import { dayChart } from "./graf.js";
import { PERIODER, recoveryPage } from "./helse.js";

let period = PERIODER[0][0]; // huskes til siden lukkes

const whole = (value) => number(value);
const pulse = (value) => number(value, 1);

// --- Siste natt og snittet nå ---

function tiles({ today, score }) {
  const { body, sleep } = today;
  const missing = () => status(null, "Siste natt mangler");
  const bodyTile = (title, unit, { value, normal, night }, state, format) => tile(title,
    value === null ? "–" : format(value), value === null ? "" : unit, state,
    plain(normal ? `Normalt ${format(normal.low)}–${format(normal.high)}.` : "Normalnivå mangler."),
    plain(night === null ? "Siste natt mangler." : `I natt: ${whole(night)}.`));
  return el("div", "fliser",
    bodyTile("HRV, 7 netter", "ms", body.hrv, status(hrvLevel(body), hrvText(body)), whole),
    bodyTile("Hvilepuls, 7 netter", "slag", body.hvilepuls, status(pulseLevel(body), pulseText(body)), pulse),
    tile("Søvn i natt", sleep.value === null ? "–" : shortHours(sleep.value), sleep.value === null ? "" : "timer",
      sleep.value === null ? missing() : status(sleep.level, sleepText(sleep)),
      plain(sleep.normal ? `Normalt ${shortHours(sleep.normal.low)}–${shortHours(sleep.normal.high)}.` : "Normalnivå mangler.")),
    tile("Søvnscore i natt", sleep.score === null ? "–" : whole(sleep.score), sleep.score === null ? "" : "av 100",
      sleep.score === null ? missing() : null,
      plain(score.now === null ? "For få netter til et snitt." : `Snitt 7 netter: ${whole(score.now)}.`)));
}

function phaseCard(phases) {
  const card = el("section", "kort rad full", el("h2", "", "Søvnfaser i natt"));
  if (!phases) return null; // flisene og varselet sier allerede at natten mangler
  const top = Math.max(...phases.map((p) => p.seconds ?? 0), 1);
  card.append(el("div", "faser", ...phases.map((p) => el("div", "fase", el("span", "", p.name),
    p.seconds === null ? el("span", "svak", "Mangler") : bar(p.seconds / top),
    el("strong", "", p.seconds === null ? "–" : shortHours(p.seconds)),
    el("span", "svak", p.usual === null ? "" : `vanlig ${shortHours(p.usual)}`)))));
  return card;
}

// --- Grafer ---

// «…, 14 min mindre enn ellers i perioden»
function change({ now, before }, { least, format, unit = "", more = "høyere", less = "lavere" }) {
  if (before === null) return "";
  const difference = now - before;
  return Math.abs(difference) < least ? ", omtrent som ellers i perioden"
    : `, ${format(Math.abs(difference))}${unit} ${difference > 0 ? more : less} enn ellers i perioden`;
}

const HRV_NAA = { "Uvanlig høy": "uvanlig høy", "Lavere enn normalt": "under normalområdet",
  "Litt over normalt": "litt over normalområdet", "Som normalt": "innenfor normalområdet" };
const PULS_NAA = ["under normalområdet", "innenfor normalområdet", "over normalområdet"];

function bodySentence(name, { value, side }, where, comparison) {
  if (value === null) return `${name} har for få netter den siste uka til å regne et snitt.`;
  return `${name} er ${side === null ? "uten normalområde ennå" : where}${comparison}.`;
}

function sleepSentence(trend, start, options) {
  if (trend.now === null) return "Det er for få netter den siste uka til å regne et snitt.";
  return `${start}${change(trend, options)}.`;
}

const LITEN = matchMedia("(max-width: 640px)");
const key = (kind, text) => el("span", "", el("i", `nokkel-${kind}`), text);
const legend = () => el("p", "tegn svak", key("punkt", "Hver natt"), key("linje", "Snitt 7 netter"),
  key("normal", "Normalt for deg"));

function chartCard(title, sentence, chart) {
  const card = el("section", "kort", el("h2", "", title));
  const measured = chart.points.filter((v) => v !== null).length;
  if (measured < 2) {
    card.append(el("p", "setning", sentence), el("p", "svak", "Det er for få målinger i perioden til å tegne en graf."));
    return card;
  }
  const missing = chart.points.length - measured;
  const notes = [missing ? `${missing} av ${chart.points.length} netter mangler.` : "",
    chart.band?.some((b) => b) && chart.band[0] === null ? "Normalområdet trenger flere tidligere netter før det kan vises." : ""];
  card.append(dayChart({ label: title, sentence, height: LITEN.matches ? 180 : 220, ...chart }));
  if (notes.some(Boolean)) card.append(el("p", "svak", notes.filter(Boolean).join(" ")));
  return card;
}

function charts(data) {
  const { today, hrv, hvilepuls, varighet, score } = recoveryPage(data, period);
  const { body } = today;
  return [
    chartCard("HRV", bodySentence("HRV", body.hrv, HRV_NAA[hrvText(body)], change(hrv, { least: 3, format: whole, unit: " ms" })),
      { ...hrv, steps: [5, 10, 20, 40], format: whole }),
    chartCard("Hvilepuls", bodySentence("Hvilepulsen", body.hvilepuls, PULS_NAA[body.hvilepuls.side + 1],
      change(hvilepuls, { least: 1, format: pulse, unit: " slag" })),
    { ...hvilepuls, steps: [1, 2, 5, 10], format: pulse, night: whole, axis: whole }),
    chartCard("Søvnlengde", sleepSentence(varighet, `Snittet siste uke er ${shortHours(varighet.now ?? 0)}`,
      { least: 600, format: hours, more: "mer", less: "mindre" }),
    { ...varighet, steps: [1800, 3600, 7200, 14400], format: shortHours }),
    chartCard("Søvnscore", sleepSentence(score, `Snittet siste uke er ${whole(score.now ?? 0)}`,
      { least: 3, format: whole }), { ...score, steps: [5, 10, 20], format: whole }),
  ];
}

export function restitusjonSide(data, content, footer) {
  const page = recoveryPage(data, period);
  const choices = el("div", "valg");
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "Velg periode for grafene");
  const holder = el("div", "grafer");
  const buttons = PERIODER.map(([days, name]) => {
    const node = Object.assign(el("button", "", name), { type: "button" });
    node.addEventListener("click", () => { period = days; update(); });
    return node;
  });
  function update() {
    buttons.forEach((node, i) => node.setAttribute("aria-pressed", String(PERIODER[i][0] === period)));
    holder.replaceChildren(...charts(data));
  }
  choices.append(...buttons);
  update();
  const phase = phaseCard(page.phases);
  content.replaceChildren(...warnings(page.today), tiles(page), ...(phase ? [phase] : []), el("div", "periode", choices, legend()), holder);
  footer.replaceChildren(el("p", "", "HRV, hvilepuls og søvn er Garmins tall og vurderes likt som på «I dag». "
    + "Normalområdene er egne anslag, ikke Garmin-tall og ikke medisinske råd. «Vanlig» er midten av de siste 60 nettene."));
}
