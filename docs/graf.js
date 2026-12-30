// Linjegraf for én kurve gjennom økten, og graf med ett punkt per døgn. Begge har avlesning når du peker, drar fingeren eller bruker piltaster.
import { date, el, number } from "./felles.js";

const NS = "http://www.w3.org/2000/svg";
function svg(tag, attributes, text) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function clockText(seconds) {
  const total = Math.round(seconds);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const two = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

function ticks(low, high, count) {
  const raw = (high - low) / count;
  const size = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((n) => n * size).find((n) => n >= raw);
  const list = [];
  for (let v = Math.ceil(low / step) * step; v <= high + 1e-9; v += step) list.push(v);
  return list;
}

// Avlesning med mus, finger og piltaster, og ny tegning når bredden endres.
function listen(holder, count, mark, selected, resize, share) {
  let width = 0;
  const point = (event) => {
    const at = share(event.clientX - holder.getBoundingClientRect().left);
    mark(Math.round(Math.min(1, Math.max(0, at)) * (count - 1)));
  };
  holder.addEventListener("pointermove", point);
  holder.addEventListener("pointerdown", point);
  holder.addEventListener("pointerleave", () => mark(null));
  holder.addEventListener("blur", () => mark(null));
  holder.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[event.key];
    if (event.key === "Home") mark(0);
    else if (event.key === "End") mark(count - 1);
    else if (move) mark(Math.min(count - 1, Math.max(0, (selected() ?? 0) + move)));
    else return;
    event.preventDefault();
  });
  new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (next && next !== width) {
      width = next;
      resize(next);
    }
  }).observe(holder);
}

const TIME_STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];

export function lineChart({ title, values, step, unit, digits = 0, height = 220 }) {
  const known = values.filter((v) => v !== null);
  const [min, max] = [Math.min(...known), Math.max(...known)];
  const pad = Math.max((max - min) * 0.08, 1);
  const [low, high] = [min >= 0 ? Math.max(0, min - pad) : min - pad, max + pad];
  const middle = known.reduce((a, b) => a + b, 0) / known.length;
  const read = el("p", "avlesning svak");
  const idle = `Fra ${number(min, digits)} til ${number(max, digits)} ${unit}`;
  read.textContent = idle;
  const holder = el("div", "graf");
  holder.tabIndex = 0;
  holder.setAttribute("role", "slider");
  holder.setAttribute("aria-label", `${title} gjennom økten`);
  holder.setAttribute("aria-valuemin", 0);
  holder.setAttribute("aria-valuemax", values.length - 1);
  holder.setAttribute("aria-valuenow", 0);
  holder.setAttribute("aria-valuetext", `${idle}, snitt ${number(middle, digits)}`);
  let selected = null;
  let width = 0;
  const left = 40;
  const bottom = 24;
  const x = (i) => left + (i / Math.max(values.length - 1, 1)) * (width - left - 8);
  const y = (v) => 8 + (1 - (v - low) / (high - low)) * (height - bottom - 8);
  let cursor;

  function draw() {
    const root = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
    for (const v of ticks(low, high, 4)) {
      root.append(svg("line", { x1: left, x2: width - 8, y1: y(v), y2: y(v), class: "rute" }),
        svg("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, number(v, digits && high - low < 4 ? 1 : 0)));
    }
    const length = (values.length - 1) * step;
    const every = TIME_STEPS.find((s) => length / s <= Math.max(2, width / 90)) ?? 14400;
    for (let t = 0; t <= length; t += every) {
      const at = x(t / step);
      root.append(svg("text", { x: at, y: height - 6,
        "text-anchor": t === 0 ? "start" : at > width - 30 ? "end" : "middle" }, clockText(t)));
    }
    let path = "";
    values.forEach((v, i) => {
      if (v === null) return;
      const before = i > 0 && values[i - 1] !== null;
      const after = values[i + 1] ?? null;
      path += `${before ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      if (!before && after === null) path += "h0.1"; // ett enkelt punkt mellom to pauser
    });
    cursor = svg("g", { class: "peker" });
    root.append(svg("path", { d: path, class: "linje" }), cursor);
    holder.replaceChildren(root);
    mark(selected);
  }

  function mark(index) {
    selected = index;
    cursor.replaceChildren();
    if (index === null) {
      read.textContent = idle;
      return;
    }
    const v = values[index];
    const text = `${clockText(index * step)}: ${v === null ? "ikke målt" : `${number(v, digits)} ${unit}`}`;
    read.textContent = text;
    holder.setAttribute("aria-valuenow", index);
    holder.setAttribute("aria-valuetext", text);
    cursor.append(svg("line", { x1: x(index), x2: x(index), y1: 8, y2: height - bottom }));
    if (v !== null) cursor.append(svg("circle", { cx: x(index), cy: y(v), r: 5 }));
  }

  listen(holder, values.length, mark, () => selected, (next) => { width = next; draw(); },
    (px) => (px - left) / (width - left - 8));
  return el("figure", "", el("figcaption", "", title, read), holder);
}

// Ett punkt per døgn. Døgn uten måling er null og blir hull.
//   points: verdien hvert døgn    line: snittet (kan utelates)    band: [{ low, high } eller null]
//   guide: vannrett, stiplet hjelpelinje    steps: mulige avstander mellom tallene på aksen
export function dayChart({ label, days, points, line, band, guide, steps, format, axis = format, height = 220 }) {
  const all = [...points, ...(line ?? []), guide, ...(band ?? []).flatMap((b) => (b ? [b.low, b.high] : []))]
    .filter((v) => v !== null && v !== undefined);
  const [min, max] = [Math.min(...all), Math.max(...all)];
  const pad = Math.max((max - min) * 0.06, steps[0] / 4);
  const [low, high] = [min - pad, max + pad];
  const step = steps.find((s) => (high - low) / s <= 5) ?? steps.at(-1);
  const measured = points.filter((v) => v !== null);
  const idle = `Fra ${format(Math.min(...measured))} til ${format(Math.max(...measured))}`;
  const read = el("figcaption", "avlesning svak", idle);
  const holder = el("div", "graf");
  holder.tabIndex = 0;
  for (const [key, value] of Object.entries({ role: "slider", "aria-label": `${label}, dag for dag`, "aria-valuemin": 0,
    "aria-valuemax": days.length - 1, "aria-valuenow": 0, "aria-valuetext": idle })) holder.setAttribute(key, value);
  let selected = null;
  let width = 0;
  let cursor;
  const [left, right, bottom] = [50, 25, 24];
  const x = (i) => left + (i / (days.length - 1)) * (width - left - right);
  const y = (v) => 8 + (1 - (v - low) / (high - low)) * (height - bottom - 8);
  const at = (i, v) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`;

  // Sammenhengende deler av en rekke, som [fra, til]
  const runs = (list) => {
    const found = [];
    list.forEach((v, i) => {
      if (v === null) return;
      if (i > 0 && list[i - 1] !== null) found.at(-1)[1] = i;
      else found.push([i, i]);
    });
    return found;
  };
  const range = ([from, to]) => Array.from({ length: to - from + 1 }, (_, n) => from + n);

  function dateLabels() {
    const short = days.length <= 40;
    return days.map((day, i) => ({ day, i })).filter(({ day, i }) => (short ? (days.length - 1 - i) % 7 === 0 : day.endsWith("-01")))
      .map(({ day, i }) => ({ i, text: date(day, short ? { day: "numeric", month: "short" } : { month: "short" }) }));
  }

  function draw() {
    const root = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
    for (const run of runs(band ?? [])) {
      const list = range(run);
      root.append(svg("path", { class: "normal", d: `M${list.map((i) => at(i, band[i].high)).join("L")}`
        + `L${list.reverse().map((i) => at(i, band[i].low)).join("L")}Z` }));
    }
    for (let v = Math.ceil(low / step) * step; v <= high; v += step) {
      root.append(svg("line", { x1: left, x2: width - right, y1: y(v), y2: y(v), class: "rute" }),
        svg("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, axis(v)));
    }
    for (const { i, text } of dateLabels()) {
      root.append(svg("text", { x: x(i), y: height - 6, "text-anchor": "middle" }, text));
    }
    if (guide !== undefined && guide !== null) {
      root.append(svg("line", { x1: left, x2: width - right, y1: y(guide), y2: y(guide), class: "hjelp" }));
    }
    const radius = Math.min(4, Math.max(1.5, (width - left) / days.length / 2.6));
    points.forEach((v, i) => {
      if (v !== null) root.append(svg("circle", { cx: x(i), cy: y(v), r: radius, class: line ? "punkt" : "punkt hoved" }));
    });
    const path = runs(line ?? []).map((run) => (run[0] === run[1] ? `M${at(run[0], line[run[0]])}h0.1`
      : `M${range(run).map((i) => at(i, line[i])).join("L")}`)).join("");
    cursor = svg("g", { class: "peker" });
    root.append(svg("path", { d: path, class: "linje dag" }), cursor);
    holder.replaceChildren(root);
    mark(selected);
  }

  function mark(index) {
    selected = index;
    cursor?.replaceChildren();
    if (index === null) {
      read.textContent = idle;
      return;
    }
    const v = points[index];
    const mean = line?.[index] ?? null;
    const normal = band?.[index];
    const text = `${date(days[index], { weekday: "short", day: "numeric", month: "short" })}: `
      + (v === null ? "mangler" : format(v)) + (mean === null ? "" : `, snitt ${format(mean)}`)
      + (line && normal ? `, normalt ${format(normal.low)}–${format(normal.high)}` : "");
    read.textContent = text;
    holder.setAttribute("aria-valuenow", index);
    holder.setAttribute("aria-valuetext", text);
    cursor.append(svg("line", { x1: x(index), x2: x(index), y1: 8, y2: height - bottom }));
    if (v !== null) cursor.append(svg("circle", { cx: x(index), cy: y(v), r: 5 }));
  }

  listen(holder, days.length, mark, () => selected, (next) => { width = next; draw(); },
    (px) => (px - left) / (width - left - right));
  return el("figure", "", read, holder);
}
