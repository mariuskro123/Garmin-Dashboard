// Små hjelpere som begge sidene bruker. All tekst settes med textContent, aldri som HTML.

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
