// Visningen av «Søvn» og «Restitusjon».
import { bar, el, hrvLevel, hrvText, number, onlyBig, plain, pulseLevel, pulseText, ruler, shortHours, sleepText,
  status, tile, warnings } from "./felles.js";
import { dayChart } from "./graf.js";
import { GJELD, LEGGETID_SLINGRING, PERIODER, recoveryPage, sleepPage } from "./helse.js";

let period = PERIODER[0][0]; // valget gjelder begge sidene og huskes til siden lukkes

const HOUR = 3600;
const clock = (minutes) => { // minutter etter kl. 12
  const total = ((Math.round(minutes) + 720) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}.${String(total % 60).padStart(2, "0")}`;
};
const duration = (seconds) => {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} t ${minutes % 60} min`;
};

// Knappene for periode, og grafene som følger valget
function periodSection(draw) {
  const choices = el("div", "valg periode");
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "Velg periode");
  const charts = el("div", "grafer");
  const buttons = PERIODER.map(([days, name]) => {
    const node = Object.assign(el("button", "", name), { type: "button" });
    node.addEventListener("click", () => { period = days; update(); });
    return node;
  });
  function update() {
    buttons.forEach((node, i) => node.setAttribute("aria-pressed", String(PERIODER[i][0] === period)));
    charts.replaceChildren(...draw(period));
  }
  choices.append(...buttons);
  update();
  return [choices, charts];
}

const key = (kind, text) => el("span", "", el("i", `nokkel-${kind}`), text);

// Ett kort: tittel, én setning om nå, graf og forklaring av tegnene
function chartCard(title, sentence, chart, keys, note) {
  const card = el("section", "kort", el("h2", "", title), el("p", "setning", sentence));
  const measured = chart.points.filter((v) => v !== null).length;
  if (measured < 2) {
    card.append(el("p", "svak", "Det er for få målinger i perioden til å tegne en graf."));
    return card;
  }
  const missing = chart.points.length - measured;
  card.append(dayChart({ label: title, ...chart }), el("p", "tegn svak", ...keys,
    el("span", "", missing ? `${missing} av ${chart.points.length} døgn mangler` : "Ingen døgn mangler")));
  if (note) card.append(el("p", "svak", note));
  return card;
}

// «Snittet siste 7 netter er X, omtrent som / Y høyere enn ellers i perioden.»
function compareText({ now, before }, { what, unit, format, diff = format, least, more, less }) {
  if (now === null) return `For få målinger ${what} til å regne et snitt.`;
  const start = `Snittet ${what} er ${format(now)}${unit}`;
  if (before === null) return `${start}.`;
  const change = now - before;
  return Math.abs(change) < least ? `${start}, omtrent som ellers i perioden.`
    : `${start}, ${diff(Math.abs(change))} ${change > 0 ? more : less} enn ellers i perioden.`;
}

// --- Søvn ---

function phaseCard(phases) {
  const card = el("section", "kort faser", el("h2", "", "Søvnfaser, siste natt"));
  if (!phases) {
    card.append(el("p", "tomt", "Søvnfaser mangler for siste natt."));
    return card;
  }
  const top = Math.max(...phases.map((p) => p.share ?? 0));
  card.append(...phases.map((p) => el("div", "fase", el("span", "", p.name),
    p.share === null ? el("span", "svak", "Mangler") : bar(p.share / top),
    el("strong", "", p.seconds === null ? "–" : shortHours(p.seconds)),
    el("span", "svak", p.usual === null ? "" : `vanlig ${shortHours(p.usual)}`))),
  el("p", "svak", "Timer og minutter, anslått av Garmin. Vanlig er midten av de siste 60 nettene dine."));
  return card;
}

function sleepTiles({ today, score }) {
  const { sleep } = today;
  const missing = () => status(null, "Siste natt mangler");
  const usual = sleep.normal ? `Normalt ${shortHours(sleep.normal.middle)}.` : "Normalnivå mangler.";
  const average = score.now === null ? "For få netter til et snitt." : `Snitt 7 netter: ${number(score.now)}.`;
  return [
    sleep.value === null ? tile("Varighet, siste natt", "–", "", missing(), plain(usual))
      : tile("Varighet, siste natt", shortHours(sleep.value), "timer", status(sleep.level, sleepText(sleep)),
        plain(usual), onlyBig("Samme vurdering som på «I dag».")),
    sleep.score === null ? tile("Søvnscore, siste natt", "–", "", sleep.value === null ? missing() : status(null, "Mangler"), plain(average))
      : tile("Søvnscore, siste natt", number(sleep.score), "av 100", null, plain(average), plain("Beregnet av Garmin.")),
  ];
}

function bedtimeText({ usual, week, weekNear, beforeShare }) {
  if (usual === null || !week) return "For få netter til å si hvor jevn leggetiden er.";
  return `Siste uke sovnet du innen ${LEGGETID_SLINGRING} minutter fra ${clock(usual)} på ${weekNear} av ${week} netter`
    + (beforeShare === null ? "." : `, mot ${number(beforeShare * 100)} % av nettene ellers i perioden.`);
}

function debtCard({ need, nights, slept, wanted, debt, perNight }) {
  const card = el("section", "kort gjeld", el("h2", "", "Søvngjeld, siste 14 netter"));
  if (debt === null) {
    card.append(el("p", "tall", "–"), status(null, need === null ? "Garmins søvnbehov mangler"
      : `For få netter: ${nights} av ${GJELD.netter}`));
  } else {
    card.append(el("p", "tall", debt < 60 ? "Ingen" : duration(debt)), el("p", "", el("strong", "anslag", "Eget anslag"),
      perNight >= 60 ? ` I snitt ${duration(perNight)} under behovet per natt.` : " Du har sovet minst så mye som behovet."));
    const row = (name, value) => el("div", "", el("dt", "", name), el("dd", "", value));
    card.append(el("dl", "", row(`Behov: ${nights} netter × ${shortHours(need)}`, duration(wanted)),
      row("Søvn i de samme nettene, med dupper", duration(slept)),
      row(perNight >= 0 ? "Søvngjeld" : "Mer enn behovet", duration(Math.abs(perNight * nights)))));
  }
  card.append(el("p", "svak", "Behovet er Garmins grunnbehov for deg. Lange netter trekker gjelden ned. "
    + `Netter uten data regnes ikke med, og det kreves minst ${GJELD.minst}. `
    + "Kroppen fører ikke regnskap time for time, så bruk tallet som en pekepinn. Det følger ikke perioden du velger over."));
  return card;
}

export function sovnSide(data, content, footer) {
  const first = sleepPage(data, period);
  const nights = "siste 7 netter";
  const time = { steps: [HOUR / 2, HOUR, 2 * HOUR, 4 * HOUR], format: shortHours };
  content.replaceChildren(...warnings(first.today),
    el("div", "natt", ...sleepTiles(first), phaseCard(first.phases)),
    ...periodSection((count) => {
      const page = sleepPage(data, count);
      const { need } = page.debt;
      const usual = page.bedtime.usual;
      return [
        chartCard("Varighet", compareText(page.duration, { what: nights, unit: "", format: shortHours,
          diff: duration, least: 600, more: "mer", less: "mindre" }), { ...page.duration, ...time, guide: need },
        [key("punkt", "Hver natt"), key("linje", "Snitt 7 netter"),
          need === null ? null : key("hjelp", `Garmins grunnbehov, ${shortHours(need)}`)]),
        chartCard("Søvnscore", compareText(page.score, { what: nights, unit: "", format: number, least: 3,
          more: "høyere", less: "lavere" }), { ...page.score, steps: [5, 10, 20], format: (v) => number(v) },
        [key("punkt", "Hver natt"), key("linje", "Snitt 7 netter")]),
        chartCard("Leggetid", bedtimeText(page.bedtime), { ...page.bedtime, steps: [30, 60, 120, 240], format: clock,
          band: usual === null ? null : page.bedtime.days.map(() => ({ low: usual - LEGGETID_SLINGRING, high: usual + LEGGETID_SLINGRING })) },
        [key("hoved", "Når du sovnet"), key("normal", `Innen ${LEGGETID_SLINGRING} min fra vanlig tid`)],
        "Tidspunktet er når klokka mener du sovnet, ikke når du la deg."),
        debtCard(page.debt),
      ];
    }));
  footer.replaceChildren(el("p", "", "Søvn, faser og score er Garmins tall. Normalnivå, vanlig leggetid og søvngjeld er egne anslag, "
    + "ikke Garmin-tall og ikke medisinske råd."));
}

// --- Restitusjon ---

function bodyTile(title, unit, { value, normal, night, nights }, state, format, note) {
  const node = tile(title, value === null ? "–" : format(value), value === null ? "" : unit, state);
  if (normal) {
    node.append(ruler(value, normal.low, normal.high),
      el("p", "svak", `Normalt ${format(normal.low)}–${format(normal.high)}.`));
  }
  node.append(el("p", "svak", `${night === null ? "Siste natt mangler." : `I natt: ${number(night)}.`} `
    + `Snitt av ${nights} netter.`), el("p", "svak bare-stor", note));
  return node;
}

const HRV_SETNING = { "Uvanlig høy": "uvanlig høyt over normalområdet ditt", "Lavere enn normalt": "under normalområdet ditt",
  "Litt over normalt": "litt over normalområdet ditt", "Som normalt": "innenfor normalområdet ditt" };
const PULS_SETNING = ["under normalområdet ditt", "innenfor normalområdet ditt", "over normalområdet ditt"];

function bodySentence(name, { value, side }, format, where) {
  if (value === null) return `For få netter de siste 7 til å regne et snitt for ${name}.`;
  return `Snittet siste 7 netter er ${format(value)}${side === null ? ", men normalområdet ditt er ikke klart ennå"
    : `, ${where}`}.`;
}

export function restitusjonSide(data, content, footer) {
  const { today } = recoveryPage(data, period);
  const { body } = today;
  const pulse = (v) => number(v, 1);
  const bandNote = ({ band }) => (band[0] === null && band.some((b) => b)
    ? "Normalområdet starter senere enn grafen, fordi det trenger 30 tidligere netter." : null);
  const bodyKeys = () => [key("punkt", "Hver natt"), key("linje", "Snitt 7 netter"), key("normal", "Normalområdet ditt")];
  const dayKeys = () => [key("punkt", "Hver dag"), key("linje", "Snitt 7 dager")];
  content.replaceChildren(...warnings(today),
    el("div", "fliser to",
      bodyTile("HRV, snitt 7 netter", "ms", body.hrv, status(hrvLevel(body), hrvText(body)), (v) => number(v),
        "Både for lav og uvanlig høy kan være et varsel."),
      bodyTile("Hvilepuls, snitt 7 netter", "slag", body.hvilepuls, status(pulseLevel(body), pulseText(body)), pulse,
        "Høy hvilepuls teller sterkest når HRV samtidig er lav.")),
    ...periodSection((count) => {
      const page = recoveryPage(data, count);
      return [
        chartCard("HRV", bodySentence("HRV", body.hrv, (v) => `${number(v)} ms`, HRV_SETNING[hrvText(body)]),
          { ...page.hrv, steps: [5, 10, 20, 40], format: (v) => number(v) }, bodyKeys(), bandNote(page.hrv)),
        chartCard("Hvilepuls", bodySentence("hvilepuls", body.hvilepuls, (v) => `${pulse(v)} slag`, PULS_SETNING[body.hvilepuls.side + 1]),
          { ...page.hvilepuls, steps: [1, 2, 5, 10], format: pulse, axis: (v) => number(v) }, bodyKeys(), bandNote(page.hvilepuls)),
        chartCard("Stress gjennom døgnet", compareText(page.stress, { what: "siste 7 dager", unit: "", format: number, least: 3,
          more: "høyere", less: "lavere" }), { ...page.stress, steps: [5, 10, 20], format: (v) => number(v) }, dayKeys(),
        "Garmins snitt for hele døgnet, fra 0 til 100. Lavere er roligere. Dagen i dag er ikke med før den er ferdig."),
        chartCard("Body Battery, høyest per dag", compareText(page.battery, { what: "siste 7 dager", unit: "", format: number, least: 3,
          more: "høyere", less: "lavere" }), { ...page.battery, steps: [5, 10, 20], format: (v) => number(v) }, dayKeys(),
        "Garmins anslag på energi, fra 0 til 100. Høyt tall betyr at du har ladet godt."),
      ];
    }));
  footer.replaceChildren(el("p", "", "HRV og hvilepuls regnes likt som på «I dag»: snittet av 7 netter mot de 60 dagene før. "
    + "Normalområdene er egne anslag, ikke Garmin-tall og ikke medisinske råd. Stress og Body Battery er bare til informasjon og påvirker ikke rådet på «I dag»."));
}
