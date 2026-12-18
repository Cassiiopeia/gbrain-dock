// Antigravity (Google's agent IDE and its `agy` CLI) harness. Per profile folder (~/.gemini, ~/.gemini-*):
//   - one HTTP MCP entry `mcpServers.gbrain = { serverUrl, headers }` in config/mcp_config.json (the path Antigravity's docs name now;
//     antigravity/mcp_config.json is the older path and is used only when that file exists and the new one does not),
//   - gbrain-dock's brain-first block in the global rules file GEMINI.md.
// Format taken from Antigravity's MCP documentation (`serverUrl`, `headers`; the legacy `url` key is not supported) and not exercised
// against a real install, so verification is "unverified". A folder counts as Antigravity only when Antigravity left its own marker
// there (antigravity/ folder, an mcp_config.json, or its app data folder for ~/.gemini): Gemini CLI also lives in ~/.gemini.

import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { findBlock, normalizeBody } from "../core/blocks.ts";
import { getPointer, jsonEqual, readJsonObject, readText } from "../core/fsutil.ts";
import { instructionsBody } from "./codex.ts";
import { blockState, jsonState, planRemoveFromReceipt } from "./executor.ts";
import { readReceipt } from "./receipts.ts";
import { replaceOwnEntryStep } from "./replaced-entry.ts";
import { BRAIN_FIRST_BLOCK_ID, ITEM_INSTRUCTIONS, ITEM_MCP, MCP_POINTER, MCP_SERVER_NAME, bearerHeaders, hasOfficialBrainFirstBlock, isDir, withMcpAddress } from "./shared.ts";
import { settingsGuideSteps } from "./settings-guide.ts";
import type { Finding, HarnessCtx, HarnessModule, Operation, Plan, Step, Target, TargetStatus } from "./types.ts";

/** Antigravity's own folders inside a profile folder, newest layout first. */
const MCP_CONFIG_PATHS = [["config", "mcp_config.json"], ["antigravity", "mcp_config.json"]] as const;

export interface AntigravityPaths {
  root: string;
  mcp: string;
  rules: string;
}

export function antigravityPaths(root: string): AntigravityPaths {
  const [current, legacy] = MCP_CONFIG_PATHS.map((parts) => join(root, ...parts));
  return { root, mcp: !existsSync(current) && existsSync(legacy) ? legacy : current, rules: join(root, "GEMINI.md") };
}

/** Where the IDE keeps its own user data, per platform; its presence shows Antigravity is installed for the default profile. */
function appDataFolders(ctx: HarnessCtx): string[] {
  return [
    join(ctx.home, "Library", "Application Support", "Antigravity"),
    join(ctx.home, "AppData", "Roaming", "Antigravity"),
    join(ctx.home, ".config", "Antigravity"),
  ];
}

function hasAntigravityMarker(root: string): boolean {
  return isDir(join(root, "antigravity")) || MCP_CONFIG_PATHS.some((parts) => existsSync(join(root, ...parts)));
}

/** ~/.gemini (when Antigravity is there) and every ~/.gemini-* profile folder that holds Antigravity's markers. */
export function discoverRoots(ctx: HarnessCtx): string[] {
  const out: string[] = [];
  const defaultRoot = join(ctx.home, ".gemini");
  if (isDir(defaultRoot) && (hasAntigravityMarker(defaultRoot) || appDataFolders(ctx).some(isDir))) out.push(defaultRoot);
  let names: string[] = [];
  try {
    names = readdirSync(ctx.home).filter((name) => /^\.gemini-/i.test(name)).sort();
  } catch {
    // home not listable: only the default profile is considered
    names = [];
  }
  for (const name of names) {
    const dir = join(ctx.home, name);
    if (isDir(dir) && hasAntigravityMarker(dir)) out.push(dir);
  }
  return out;
}

export function desiredEntry(ctx: HarnessCtx): Record<string, unknown> | null {
  if (!ctx.mcp.token) return null;
  return { serverUrl: ctx.mcp.url, headers: bearerHeaders(ctx.mcp.token) };
}

function describeEntry(entry: unknown): string {
  if (!entry || typeof entry !== "object") return "not an object";
  const fields = entry as Record<string, unknown>;
  const url = typeof fields.serverUrl === "string" ? fields.serverUrl : typeof fields.url === "string" ? fields.url : null;
  if (url) {
    const headers = fields.headers && typeof fields.headers === "object" ? Object.keys(fields.headers as object) : [];
    return `HTTP ${url}${headers.length ? ` (headers: ${headers.join(", ")})` : " (no headers)"}`;
  }
  if (typeof fields.command === "string") return `stdio ${fields.command}`;
  return "unknown shape";
}

/** Other mcpServers entries that also point at gbrain under another name. */
function lookalikes(doc: Record<string, unknown> | null, url: string): string[] {
  const servers = doc?.mcpServers;
  if (!servers || typeof servers !== "object") return [];
  const out: string[] = [];
  for (const [name, entry] of Object.entries(servers as Record<string, unknown>)) {
    if (name === MCP_SERVER_NAME || !entry || typeof entry !== "object") continue;
    const server = entry as Record<string, unknown>;
    const text = `${String(server.serverUrl ?? "")} ${String(server.url ?? "")} ${String(server.command ?? "")} ${Array.isArray(server.args) ? server.args.join(" ") : ""}`;
    if (server.serverUrl === url || server.url === url || /gbrain/i.test(text)) out.push(name);
  }
  return out;
}

type DockState = "absent" | "managed" | "modified";

interface Inspection {
  paths: AntigravityPaths;
  findings: Finding[];
  readState: "missing" | "invalid" | "ok";
  mcp: DockState | "foreign";
  current: unknown;
  /** Brain-first block: gbrain-dock's, or one gbrain wrote itself ("official"). */
  rules: DockState | "official";
}

function inspect(ctx: HarnessCtx, target: Target): Inspection {
  const paths = antigravityPaths(target.root);
  const receipt = readReceipt(ctx.stateDir, "antigravity", target.root);
  const findings: Finding[] = [];
  const read = readJsonObject(paths.mcp);
  let mcp: Inspection["mcp"] = "absent";
  let current: unknown;
  if (read.state === "invalid") {
    findings.push({ item: ITEM_MCP, path: paths.mcp, owner: "unknown", state: "other", detail: `mcp_config.json is not valid JSON (${read.error}); gbrain-dock leaves it alone` });
  } else {
    const doc = read.state === "ok" ? read.value : null;
    current = doc ? getPointer(doc, MCP_POINTER) : undefined;
    const fromReceipt = jsonState(receipt, paths.mcp, MCP_POINTER);
    if (fromReceipt === "managed" || fromReceipt === "modified") mcp = fromReceipt;
    else mcp = current === undefined ? "absent" : "foreign";
    if (mcp === "absent") findings.push({ item: ITEM_MCP, path: paths.mcp, owner: "gbrain-dock", state: "absent", detail: read.state === "missing" ? "mcp_config.json does not exist" : "no mcpServers.gbrain entry" });
    else if (mcp === "foreign") findings.push({ item: ITEM_MCP, path: paths.mcp, owner: "user", state: "foreign", detail: `mcpServers.gbrain not written by gbrain-dock: ${describeEntry(current)}`, ...withMcpAddress(current) });
    else findings.push({ item: ITEM_MCP, path: paths.mcp, owner: "gbrain-dock", state: mcp, detail: `gbrain-dock entry: ${describeEntry(current)}` });
    for (const name of lookalikes(doc, ctx.mcp.url)) {
      findings.push({ item: "mcp_other", path: paths.mcp, owner: "user", state: "foreign", detail: `mcpServers.${name} also points at gbrain; gbrain-dock does not manage other names (remove it by hand to avoid duplicate tools)` });
    }
  }

  const rulesText = readText(paths.rules);
  const fromReceipt = blockState(receipt, paths.rules, BRAIN_FIRST_BLOCK_ID);
  let rules: Inspection["rules"] = fromReceipt === "managed" || fromReceipt === "modified" ? fromReceipt : "absent";
  if (rules === "absent" && hasOfficialBrainFirstBlock(rulesText)) rules = "official";
  if (rules === "official") findings.push({ item: ITEM_INSTRUCTIONS, path: paths.rules, owner: "gbrain", state: "official", detail: "gbrain brain-first block" });
  else if (rules === "absent") findings.push({ item: ITEM_INSTRUCTIONS, path: paths.rules, owner: "gbrain-dock", state: "absent", detail: "no brain-first block" });
  else findings.push({ item: ITEM_INSTRUCTIONS, path: paths.rules, owner: "gbrain-dock", state: rules, detail: "gbrain-dock brain-first block" });

  return { paths, findings, readState: read.state, mcp, current, rules };
}

function connectionOf(ins: Inspection): TargetStatus["connection"] {
  if (ins.readState === "invalid") return "not_connected";
  if (ins.mcp === "managed") return "gbrain-dock";
  if (ins.mcp === "modified") return "modified";
  if (ins.mcp === "foreign") return "user";
  return "not_connected";
}

async function status(ctx: HarnessCtx, target: Target): Promise<TargetStatus> {
  const ins = inspect(ctx, target);
  const notes = [
    "MCP entry shape (`mcpServers.gbrain = { serverUrl, headers: { Authorization } }`) follows Antigravity's MCP documentation; it was not checked against a running Antigravity.",
    "Rules go to the global GEMINI.md of the profile folder (the file the IDE's Customizations > Global creates).",
  ];
  if (ins.paths.mcp !== join(target.root, ...MCP_CONFIG_PATHS[0])) notes.push("an older antigravity/mcp_config.json is in use because config/mcp_config.json does not exist.");
  if (ins.readState === "invalid") notes.push(`${ins.paths.mcp} is not valid JSON: nothing is written until it is fixed by hand.`);
  if (!ctx.mcp.token) notes.push("no MCP token stored yet: install skips the MCP entry until `gbrain-dock setup` issues one.");
  return { target, connection: connectionOf(ins), findings: ins.findings, verification: "unverified", notes };
}

function mcpSteps(ctx: HarnessCtx, ins: Inspection, op: Operation): Step[] {
  const path = ins.paths.mcp;
  const want = desiredEntry(ctx);
  const skip = (reason: string, summary = "MCP entry not written"): Step[] => [{ op: "skip", item: ITEM_MCP, path, reason, summary }];
  if (!want) return skip("no MCP token yet (run gbrain-dock setup first)");
  if (ins.readState === "invalid") return skip("mcp_config.json is not valid JSON; fix it by hand");
  if (ins.mcp === "modified") return skip("entry edited by hand since gbrain-dock wrote it", "MCP entry left as is");
  if (ins.mcp === "foreign" && op === "replace") return [replaceOwnEntryStep(path, want)];
  if (ins.mcp === "foreign") return skip("a gbrain entry gbrain-dock did not write is present; left as is", "MCP entry left as is");
  if (ins.mcp === "managed" && jsonEqual(ins.current, want)) return skip("already up to date", "MCP entry unchanged");
  return [{ op: "json_set", path, pointer: MCP_POINTER, value: want, item: ITEM_MCP, summary: ins.mcp === "absent" ? "add mcpServers.gbrain (HTTP, serverUrl)" : "update mcpServers.gbrain" }];
}

function rulesSteps(ctx: HarnessCtx, ins: Inspection): Step[] {
  const path = ins.paths.rules;
  const body = instructionsBody(ctx);
  const skip = (reason: string, summary: string): Step[] => [{ op: "skip", item: ITEM_INSTRUCTIONS, path, reason, summary }];
  if (ins.rules === "official") return skip("gbrain's own brain-first block is present", "official block kept");
  if (ins.rules === "modified") return skip("gbrain-dock block edited by hand", "brain-first block left as is");
  const current = findBlock(readText(path) ?? "", BRAIN_FIRST_BLOCK_ID, "html");
  if (ins.rules === "managed" && current && normalizeBody(current.body) === normalizeBody(body)) return skip("already up to date", "brain-first block unchanged");
  return [{ op: "block_upsert", path, id: BRAIN_FIRST_BLOCK_ID, style: "html", body, item: ITEM_INSTRUCTIONS, summary: ins.rules === "absent" ? "add gbrain-dock's brain-first block to GEMINI.md" : "refresh gbrain-dock's brain-first block" }];
}

async function plan(ctx: HarnessCtx, target: Target, op: Operation): Promise<Plan> {
  if (op === "remove") return planRemoveFromReceipt(ctx, target);
  const ins = inspect(ctx, target);
  return { harness: "antigravity", target, operation: op, steps: [...mcpSteps(ctx, ins, op), ...rulesSteps(ctx, ins), ...settingsGuideSteps(ctx, target, ins.paths.rules)], warnings: [] };
}

export const antigravityModule: HarnessModule = {
  id: "antigravity",
  label: "Antigravity",
  canReplaceOwnEntry: true,
  detect(ctx) {
    const defaultRoot = join(ctx.home, ".gemini");
    return discoverRoots(ctx).map((root) => {
      const id = root === defaultRoot ? "default" : basename(root);
      return { harness: "antigravity" as const, id, label: id === "default" ? "Antigravity" : `Antigravity ${id}`, root };
    });
  },
  status,
  plan,
};
