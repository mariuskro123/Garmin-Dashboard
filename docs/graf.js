// Linjegraf for én kurve gjennom økten, med avlesning når du peker, drar fingeren eller bruker piltaster.
import { el, number } from "./felles.js";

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

  const point = (event) => {
    const at = (event.clientX - holder.getBoundingClientRect().left - left) / (width - left - 8);
    mark(Math.round(Math.min(1, Math.max(0, at)) * (values.length - 1)));
  };
  holder.addEventListener("pointermove", point);
  holder.addEventListener("pointerdown", point);
  holder.addEventListener("pointerleave", () => mark(null));
  holder.addEventListener("blur", () => mark(null));
  holder.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[event.key];
    if (event.key === "Home") mark(0);
    else if (event.key === "End") mark(values.length - 1);
    else if (move) mark(Math.min(values.length - 1, Math.max(0, (selected ?? 0) + move)));
    else return;
    event.preventDefault();
  });
  new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (next && next !== width) {
      width = next;
      draw();
    }
  }).observe(holder);
  return el("figure", "", el("figcaption", "", title, read), holder);
}
