// Existing gbrain screen, "What was found": gbrain, its brain, what runs on it, and the AI tools connected to it. Names only, nothing changes.

import { esc } from "../core.js";
import { t } from "../i18n.js";

/** Real product names by harness id. */
const TOOL_NAMES = { "claude-code": "Claude Code", codex: "Codex", omp: "omp", pi: "pi" };

const lineHtml = (label, text, isWarn = false) => `<li class="eg-fact"><b>${esc(label)}</b><span class="${isWarn ? "is-warn" : ""}">${esc(text)}</span></li>`;

function brainText(brain) {
  if (brain.engine === "postgres") return t(brain.databaseEndpoint ? "existingGbrain.brain.postgres" : "existingGbrain.brain.postgresUnknown", { address: brain.databaseEndpoint ?? "" });
  return t("existingGbrain.brain.folder", { folder: brain.folder });
}

/** AI tools with their gbrain entries: "Claude Code: gbrain, gbrain-team · Codex: gbrain". */
function toolsText(connectedTools) {
  const byTool = new Map();
  for (const entry of connectedTools) byTool.set(entry.tool, [...(byTool.get(entry.tool) ?? []), entry.serverName]);
  return [...byTool].map(([tool, names]) => `${TOOL_NAMES[tool] ?? tool}: ${names.join(", ")}`).join(" · ");
}

/** The facts list; a missing kind (no server, no job, no tool) leaves its line out. */
export function foundHtml(view) {
  const lines = [lineHtml(t("existingGbrain.found.gbrain"), view.version ? t("existingGbrain.found.version", { version: view.version }) : t("existingGbrain.found.installed"))];
  lines.push(lineHtml(t("existingGbrain.found.brain"), brainText(view.brain)));
  if (view.brain.isRemote) lines.push(lineHtml(t("existingGbrain.found.shared"), t("existingGbrain.found.sharedBody"), true));
  if (view.servers.length) lines.push(lineHtml(t("existingGbrain.found.servers"), view.servers.map((server) => t(server.port ? "existingGbrain.found.serverPort" : "existingGbrain.found.serverDefault", { port: server.port ?? "" })).join(", ")));
  if (view.backgroundJobs.length) lines.push(lineHtml(t("existingGbrain.found.jobs"), view.backgroundJobs.join(", ")));
  if (view.connectedTools.length) lines.push(lineHtml(t("existingGbrain.found.tools"), `${toolsText(view.connectedTools)} (${t("existingGbrain.found.connected")})`));
  return `<ul class="eg-facts">${lines.join("")}</ul>`;
}
