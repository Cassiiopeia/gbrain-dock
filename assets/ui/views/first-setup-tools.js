// First setup, "AI tools": the tools found on this PC (Claude Code, Codex, omp, pi) with an on/off each; not-installed ones are left out.
// On = connected to the brain; for a tool that ran on the old brain, on also means "uses the copy" when a copy is made.

import { apiFetch, esc } from "../core.js";
import { artSlotHtml } from "./first-setup-art.js";
import { t } from "../i18n.js";

/** Real product names by harness id (the picture is a neutral asset icon, vendor logos are not used). */
export const TOOL_NAMES = { "claude-code": "Claude Code", codex: "Codex", omp: "omp", pi: "pi", antigravity: "Antigravity" };
/** Mark of each tool: asset id (drawing slot) > line icon until it is drawn. */
export const TOOL_ICONS = { "claude-code": "toolClaudeCode", codex: "toolCodex", omp: "toolOmp", pi: "toolPi", antigravity: "toolAntigravity" };
const TOOL_ORDER = Object.keys(TOOL_NAMES);
/** Connection states that mean the tool already has a gbrain entry of its own, which a plain connect leaves as it is. */
const OWN_ENTRY_STATES = new Set(["user", "official", "modified", "mixed"]);

/** The tools that can work with the brain: found here, one line per tool (profiles of one tool share a line), `unverified` ones left out. */
export async function loadTools() {
  const items = await apiFetch("/api/harnesses");
  const byTool = new Map();
  for (const item of items) {
    const id = item.target.harness;
    if (!TOOL_NAMES[id] || item.verification === "unverified") continue;
    const entry = byTool.get(id) ?? { id, name: TOOL_NAMES[id], targets: [], isOn: true };
    entry.targets.push({ id: item.target.id, isConnected: item.connection === "gbrain-dock", hasOwnEntry: OWN_ENTRY_STATES.has(item.connection) });
    byTool.set(id, entry);
  }
  return TOOL_ORDER.filter((id) => byTool.has(id)).map((id) => byTool.get(id));
}

/** Whether a tool ran on the old brain and is switched to the copy with its toggle. */
export const isRepointable = (tool, plan) => !!plan?.toolsOnOldBrain.repointable.some((entry) => entry.tool === tool.id);

const rowHtml = (tool, isCopyChosen, plan) => {
  const sub = isCopyChosen && tool.isOn && isRepointable(tool, plan) ? `<small>${t("firstSetup.toolUsesCopy")}</small>` : "";
  return `<label class="fs-tool">${artSlotHtml(`tool-${tool.id}`, TOOL_ICONS[tool.id], { size: "large", className: "fs-art fs-tool-icon" })}<span class="fs-tool-text"><b>${esc(tool.name)}</b>${sub}</span><input class="fs-switch" type="checkbox" role="switch" data-fs-tool="${tool.id}" ${tool.isOn ? "checked" : ""}></label>`;
};

/** The tools of the plan row: one line each, then one line for the tools that stay on the old brain (only when it applies). */
export function toolsHtml({ tools, isCopyChosen, plan, shellPath }) {
  const stay = isCopyChosen ? tools.filter((tool) => tool.isOn && !isRepointable(tool, plan) && tool.targets.some((target) => target.hasOwnEntry)).map((tool) => tool.name) : [];
  const stayLine = stay.length ? `<p class="fs-line">${t("firstSetup.toolsStay", { tools: esc(stay.join(", ")) })}</p>` : "";
  return `${tools.map((tool) => rowHtml(tool, isCopyChosen, plan)).join("")}${stayLine}${bunPathNoteHtml(tools, shellPath)}`;
}

/** macOS: omp or pi is switched on and bun is not on PATH: the step to do, without holding the setup back. */
export function bunPathNoteHtml(tools, shellPath) {
  const isNeeded = tools.some((tool) => tool.isOn && (tool.id === "omp" || tool.id === "pi"));
  if (!isNeeded || !shellPath?.manual) return "";
  return `<p class="fs-line is-warn">${t("bunShell.setupNote")}</p><p class="fs-line"><code>${esc(shellPath.manual)}</code></p>`;
}

/** Connects the tools left on; the ones already connected are skipped. Returns the names that failed. */
export async function connectTools(tools) {
  const failed = [];
  for (const tool of tools.filter((entry) => entry.isOn)) {
    for (const target of tool.targets.filter((entry) => !entry.isConnected)) {
      try {
        await apiFetch("/api/harnesses/apply", { method: "POST", body: JSON.stringify({ harness: tool.id, targetId: target.id, operation: "install", confirmed: true }) });
      } catch {
        failed.push(tool.name);
      }
    }
  }
  return [...new Set(failed)];
}
