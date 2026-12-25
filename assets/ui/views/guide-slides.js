// The three explanation pictures of the first-run guide (knowledge store, team store, invite): inline SVG, moved by
// guide.css only. Every part sits at a readable resting place, so without motion the picture still tells the story.

import { esc } from "../core.js";
import { t } from "../i18n.js";

const label = (x, y, key) => `<text class="gs-label" x="${x}" y="${y}" text-anchor="middle">${esc(t(key))}</text>`;

const box = (x, y, w, h, cls = "") => `<rect class="gs-box ${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>`;

/** Print offset under an object: a small dot screen. */
const halftone = (x, y) => `<path class="gs-halftone" d="${[0, 1].flatMap((row) => Array.from({ length: 15 }, (_, column) => `M${x + column * 7 + row * 3.5} ${y + row * 6}h0`)).join("")}"/>`;

/** The store of knowledge: a sheet of lines standing in a wide pink tray. */
const store = (x, y) => `${halftone(x + 2, y + 102)}<path class="gs-inside" d="M${x + 10} ${y + 58}h84l10 16H${x}z"/>${box(x + 18, y, 68, 82, "gs-main")}${[0, 1, 2].map((i) => `<rect class="gs-row gs-row-${i}" x="${x + 30}" y="${y + 14 + i * 16}" width="44" height="8" rx="4"/>`).join("")}<path class="gs-tray" d="M${x - 2} ${y + 72}h38c2 14 30 14 32 0h38l-7 24H${x + 5}z"/>`;

const page = (x, y) => `${box(x, y, 52, 62)}<path class="gs-fold" d="M${x + 36} ${y}v16h16z"/><path class="gs-line" d="M${x + 12} ${y + 24}h28M${x + 12} ${y + 31}h28M${x + 12} ${y + 42}h18"/>`;

const talk = (x, y) => `<path class="gs-box" d="M${x} ${y}h56a8 8 0 0 1 8 8v26a8 8 0 0 1-8 8h-34l-14 12v-12h-8a8 8 0 0 1-8-8v-26a8 8 0 0 1 8-8z"/><path class="gs-line" d="M${x + 8} ${y + 15}h40M${x + 8} ${y + 27}h26"/>`;

const screen = (x, y) => `${box(x, y, 64, 42)}<path class="gs-line" d="M${x + 20} ${y + 52}h24M${x + 32} ${y + 42}v10"/>`;

const person = (x, y) => `<circle class="gs-box" cx="${x}" cy="${y}" r="17"/><path class="gs-box" d="M${x - 30} ${y + 62}c0-22 13-36 30-36s30 14 30 36z"/>`;

const dot = (cls, x, y) => `<circle class="gs-dot ${cls}" cx="${x}" cy="${y}" r="5"/>`;

const svg = (body, key) => `<svg class="guide-art" viewBox="0 0 440 220" role="img" aria-label="${esc(t(key))}">${body}</svg>`;

const storeArt = () =>
  svg(
    `${page(36, 22)}${talk(30, 122)}
    <path class="gs-wire" d="M94 53C130 53 130 100 168 100M100 148C130 148 130 116 168 116M272 108H338"/>
    ${store(168, 60)}${screen(340, 82)}
    ${dot("gs-in-a", 133, 75)}${dot("gs-in-b", 133, 134)}${dot("gs-out", 305, 108)}
    ${label(62, 104, "guide.art.documents")}${label(62, 202, "guide.art.talks")}${label(220, 190, "guide.art.yourStore")}${label(372, 160, "guide.art.aiTool")}`,
    "guide.slide1.title",
  );

const teamArt = () =>
  svg(
    `<path class="gs-wire" d="M100 52C140 52 140 96 168 96M100 162C140 162 140 120 168 120M340 108H272"/>
    ${screen(36, 26)}${screen(36, 136)}${screen(340, 86)}${store(168, 60)}
    <circle class="gs-ring" cx="220" cy="108" r="74"/>
    ${dot("gs-team-a", 135, 74)}${dot("gs-team-b", 135, 141)}${dot("gs-team-c", 306, 108)}
    ${label(68, 100, "guide.art.teammate")}${label(68, 210, "guide.art.teammate")}${label(372, 164, "guide.art.you")}${label(220, 204, "guide.art.teamStore")}`,
    "guide.slide2.title",
  );

const inviteArt = () =>
  svg(
    `<path class="gs-wire" d="M104 100H336"/>
    ${person(68, 76)}${person(372, 76)}
    <g class="gs-letter">${box(192, 66, 56, 68, "gs-main gs-invite")}<circle class="gs-key" cx="212" cy="94" r="8"/><path class="gs-key-stem" d="M220 94h16M232 94v8"/><path class="gs-line" d="M204 116h32"/></g>
    ${label(68, 164, "guide.art.manager")}${label(220, 164, "guide.art.inviteFile")}${label(372, 164, "guide.art.teammate")}`,
    "guide.slide3.title",
  );

export const SLIDES = [
  { title: "guide.slide1.title", body: "guide.slide1.body", art: storeArt },
  { title: "guide.slide2.title", body: "guide.slide2.body", art: teamArt },
  { title: "guide.slide3.title", body: "guide.slide3.body", art: inviteArt },
];
