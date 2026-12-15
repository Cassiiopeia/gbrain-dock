// Dashboard performance card: the latest value of each measurement, its trend over the kept samples and the limits passed.

import { esc, fmtBytes } from "../core.js";
import { icon } from "../icons.js";
import { LOCALE, t } from "../i18n.js";

const GB = 1024 ** 3;
const WIDTH = 200;
const HEIGHT = 44;
const PAD = 4;
/** A silence longer than this many intervals means the app was off: the line is not drawn across it. */
const GAP_INTERVALS = 3;
const TABLE_ROWS = 10;

const number = (value) => Math.round(value).toLocaleString(LOCALE);
const milliseconds = (value) => t("performance.milliseconds", { value: number(value) });
const when = (iso) => new Date(iso).toLocaleString(LOCALE, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** `limitOf` turns the limit of a warning into the unit of the sample values; `isSparse` series join across missing values. */
const METRICS = [
  { name: "serverMs", field: "serverMs", format: milliseconds },
  { name: "searchMs", field: "searchMs", format: milliseconds, isSparse: true },
  { name: "searches", field: "searches", format: number },
  { name: "brainGb", field: "brainBytes", format: fmtBytes, limitOf: (limit) => limit * GB },
  { name: "pages", field: "pages", format: number },
  { name: "pendingEmbeddings", field: "pendingEmbeddings", format: number },
  { name: "pendingSummaries", field: "pendingSummaries", format: number },
];

function points(metric, samples) {
  return samples.flatMap((sample) => (sample[metric.field] == null ? [] : [{ at: Date.parse(sample.at), iso: sample.at, value: sample[metric.field] }]));
}

function scales(values, limit) {
  const first = values[0].at;
  const span = values[values.length - 1].at - first;
  const top = Math.max(...values.map((point) => point.value), limit ?? 0) * 1.1 || 1;
  return {
    x: (at) => (span ? PAD + ((at - first) / span) * (WIDTH - PAD * 2) : WIDTH - PAD),
    y: (value) => HEIGHT - PAD - (value / top) * (HEIGHT - PAD * 2),
  };
}

function linePath(metric, samples, scale, maxGap) {
  let path = "";
  let previous = null;
  for (const sample of samples) {
    const value = sample[metric.field];
    if (value == null) {
      if (!metric.isSparse) previous = null;
      continue;
    }
    const at = Date.parse(sample.at);
    const isJoined = previous !== null && (metric.isSparse || at - previous <= maxGap);
    // h0 draws a lone point as a round dot.
    path += `${isJoined ? "L" : "M"}${scale.x(at).toFixed(1)} ${scale.y(value).toFixed(1)}${isJoined ? "" : "h0"}`;
    previous = at;
  }
  return path;
}

function rangeText(metric, values) {
  const all = values.map((point) => point.value);
  return t("performance.range", { min: metric.format(Math.min(...all)), max: metric.format(Math.max(...all)), from: when(values[0].iso) });
}

function warningLimit(metric, warning) {
  if (!warning) return null;
  return metric.limitOf ? metric.limitOf(warning.limit) : warning.limit;
}

const dotPath = (scale, point) => `M${scale.x(point.at).toFixed(1)} ${scale.y(point.value).toFixed(1)}h0`;

function tileHtml(metric, view) {
  const label = t(`performance.${metric.name}`);
  const values = points(metric, view.samples);
  if (!values.length) {
    return `<div class="perf-tile"><span class="perf-label muted">${esc(label)}</span><span class="perf-empty muted">${esc(t(metric.isSparse ? "performance.noSearches" : "performance.noValues"))}</span></div>`;
  }
  const warning = view.warnings.find((entry) => entry.metric === metric.name);
  const limit = warningLimit(metric, warning);
  const scale = scales(values, limit);
  const last = values[values.length - 1];
  const limitLine = limit === null ? "" : `<line class="perf-limit" x1="0" x2="${WIDTH}" y1="${scale.y(limit).toFixed(1)}" y2="${scale.y(limit).toFixed(1)}" />`;
  const pill = warning ? `<span class="pill pill-warn">${icon("statusWarn", { size: 13 })}${esc(t("performance.overLimit", { limit: metric.format(limit) }))}</span>` : "";
  const range = rangeText(metric, values);
  // The newest health check got no answer: an older time must not read as the current one.
  const isSilent = metric.name === "serverMs" && view.samples.at(-1).serverMs === null;
  return `
    <div class="perf-tile${warning ? " perf-warned" : ""}" data-metric="${metric.name}">
      <span class="perf-label muted">${esc(label)}</span>
      <span class="perf-value">${esc(isSilent ? t("performance.noAnswer") : metric.format(last.value))}</span>
      ${pill}
      <svg class="perf-chart" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" tabindex="0" role="img" aria-label="${esc(`${label}. ${range}`)}">
        ${limitLine}
        <path class="perf-line" d="${linePath(metric, view.samples, scale, view.intervalMinutes * 60_000 * GAP_INTERVALS || Infinity)}" />
        <path class="perf-dot" d="${dotPath(scale, last)}" />
      </svg>
      <span class="perf-readout muted" data-range="${esc(range)}">${esc(range)}</span>
    </div>`;
}

function tableHtml(view) {
  const rows = view.samples.slice(-TABLE_ROWS).reverse();
  const cell = (metric, sample) => (sample[metric.field] == null ? "–" : esc(metric.format(sample[metric.field])));
  return `
    <details class="perf-table">
      <summary>${esc(t("performance.recentValues"))}</summary>
      <table style="overflow-wrap: normal">
        <thead><tr><th>${esc(t("performance.time"))}</th>${METRICS.map((metric) => `<th>${esc(t(`performance.${metric.name}`))}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((sample) => `<tr><td>${esc(when(sample.at))}</td>${METRICS.map((metric) => `<td>${cell(metric, sample)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
    </details>`;
}

/** Shows the value under the pointer (or the one chosen with the arrow keys) in the line below the chart. */
function bindReadout(tile, metric, view) {
  const chart = tile.querySelector(".perf-chart");
  if (!chart) return;
  const readout = tile.querySelector(".perf-readout");
  const values = points(metric, view.samples);
  const dot = chart.querySelector(".perf-dot");
  // The marker and line must use the same scale, including a warning above the peak.
  const warning = view.warnings.find((entry) => entry.metric === metric.name);
  const scale = scales(values, warningLimit(metric, warning));
  let chosen = values.length - 1;
  const show = (index) => {
    chosen = Math.max(0, Math.min(values.length - 1, index));
    dot.setAttribute("d", dotPath(scale, values[chosen]));
    readout.textContent = `${when(values[chosen].iso)} · ${metric.format(values[chosen].value)}`;
  };
  const reset = () => {
    chosen = values.length - 1;
    dot.setAttribute("d", dotPath(scale, values[chosen]));
    readout.textContent = readout.dataset.range;
  };
  chart.addEventListener("pointermove", (event) => {
    const box = chart.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    let nearest = 0;
    values.forEach((point, index) => {
      if (Math.abs(scale.x(point.at) - x) < Math.abs(scale.x(values[nearest].at) - x)) nearest = index;
    });
    show(nearest);
  });
  chart.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show(chosen + (event.key === "ArrowLeft" ? -1 : 1));
  });
  chart.addEventListener("pointerleave", reset);
  chart.addEventListener("blur", reset);
}

/** Draws the card into `element` from the answer of /api/metrics. */
export function renderPerformance(view, element) {
  const isOff = view.intervalMinutes === 0;
  const note = isOff ? t("performance.off") : t("performance.every", { minutes: view.intervalMinutes });
  const body = view.samples.length
    ? `<div class="perf-grid">${METRICS.map((metric) => tileHtml(metric, view)).join("")}</div>${tableHtml(view)}`
    : `<p class="muted">${esc(isOff ? t("performance.off") : t("performance.first"))}</p>`;
  const wasTableOpen = element.querySelector(".perf-table")?.open;
  element.innerHTML = `
    <section class="card perf-card" aria-label="${esc(t("performance.title"))}">
      <div class="card-header"><span class="card-title">${esc(t("performance.title"))}</span>${view.samples.length ? `<span class="muted">${esc(note)}</span>` : ""}</div>
      ${body}
    </section>`;
  if (wasTableOpen) element.querySelector(".perf-table")?.setAttribute("open", "");
  for (const metric of METRICS) {
    const tile = element.querySelector(`[data-metric="${metric.name}"]`);
    if (tile) bindReadout(tile, metric, view);
  }
}
