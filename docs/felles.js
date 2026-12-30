// Små hjelpere som sidene deler. All tekst settes med textContent, aldri som HTML.

export const number = (value, digits = 0) => new Intl.NumberFormat("nb-NO",
  { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
export function hours(seconds) {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} t ${minutes % 60} min`;
}
export function shortHours(seconds) {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}
export const klokke = (text) => text.slice(11, 16).replace(":", ".");
export const date = (day, options) => new Intl.DateTimeFormat("nb-NO", { timeZone: "UTC", ...options })
  .format(new Date(day));

export function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

// Et enkelt, vannrett stolpediagram brukt i lister. share er 0 til 1.
export function bar(share) {
  const node = el("div", "stolpe", el("i"));
  node.setAttribute("aria-hidden", "true");
  node.firstChild.style.width = `${share * 100}%`;
  return node;
}

// --- Deler som brukes på flere sider. Tekstene ligger her, så sidene alltid sier det samme ---

const HENT_URL = "https://github.com/mariuskro123/Garmin-Dashboard/actions/workflows/hent-data.yml";
const STATUS = ["bra", "obs", "darlig"];
export const status = (level, text) => el("span", `status ${STATUS[level] ?? ""}`, text);

export function warning(title, ...text) {
  return el("section", "kort varsel", el("strong", "", title), ...text);
}

export function warnings({ state }) {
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

export function tile(title, value, unit, state, ...notes) {
  return el("section", "kort flis", el("h2", "", title),
    el("p", "tall", value, unit ? el("small", "", ` ${unit}`) : null), state,
    ...notes.map(([text, big]) => el("p", `svak${big ? " bare-stor" : ""}`, text)));
}

export const plain = (text) => [text];
export const onlyBig = (text) => [text, true]; // vises bare på store skjermer

export function hrvText({ hrv }) {
  if (hrv.value === null) return "For få netter";
  if (hrv.side === null) return "Normalnivå mangler";
  if (hrv.veryHigh) return "Uvanlig høy";
  return hrv.side < 0 ? "Lavere enn normalt" : hrv.side > 0 ? "Litt over normalt" : "Som normalt";
}
export const hrvLevel = ({ hrv }) => (hrv.side === null ? null : hrv.side < 0 || hrv.veryHigh ? 1 : 0);

export function pulseText({ hvilepuls }) {
  if (hvilepuls.value === null || hvilepuls.side === null) return "For få netter";
  return ["Lavere enn normalt", "Innenfor normalt", "Høyere enn normalt"][hvilepuls.side + 1];
}
export const pulseLevel = ({ hvilepuls }) => (hvilepuls.side === null ? null : hvilepuls.side > 0 ? 1 : 0);

export function sleepText(sleep) {
  if (sleep.level === 0 && sleep.side > 0) return "Lengre enn normalt";
  return ["Som normalt", "Kortere enn normalt", "Mye kortere enn normalt"][sleep.level] ?? "For få netter";
}

// En linjal der det grå feltet er normalområdet og prikken er dagens verdi.
export function ruler(value, low, high) {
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
