// Cursor harness: one HTTP MCP entry in the global ~/.cursor/mcp.json (`mcpServers.gbrain = { url, headers }`).
// Cursor has no global rules file gbrain-dock can write (gbrain itself writes only project rules, .cursor/rules/*.mdc),
// so the brain-first instructions are left to `gbrain setup cursor` inside each project: verification "mcp_only".

import { existsSync } from "node:fs";
import { join } from "node:path";
import { getPointer, jsonEqual, readJsonObject } from "../core/fsutil.ts";
import { jsonState, planRemoveFromReceipt } from "./executor.ts";
import { readReceipt } from "./receipts.ts";
import { replaceOwnEntryStep } from "./replaced-entry.ts";
import { ITEM_MCP, MCP_POINTER, MCP_SERVER_NAME, bearerHeaders, withMcpAddress } from "./shared.ts";
import type { Finding, HarnessCtx, HarnessModule, Operation, Plan, Step, Target, TargetStatus } from "./types.ts";

export function cursorRoot(ctx: HarnessCtx): string {
  return join(ctx.home, ".cursor");
}

export function desiredEntry(ctx: HarnessCtx): Record<string, unknown> | null {
  if (!ctx.mcp.token) return null;
  return { url: ctx.mcp.url, headers: bearerHeaders(ctx.mcp.token) };
}

function describeEntry(entry: unknown): string {
  if (!entry || typeof entry !== "object") return "not an object";
  const fields = entry as Record<string, unknown>;
  if (typeof fields.url === "string") {
    const headers = fields.headers && typeof fields.headers === "object" ? Object.keys(fields.headers as object) : [];
    return `HTTP ${fields.url}${headers.length ? ` (headers: ${headers.join(", ")})` : " (no headers)"}`;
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
    const text = `${String(server.url ?? "")} ${String(server.command ?? "")} ${Array.isArray(server.args) ? server.args.join(" ") : ""}`;
    if (server.url === url || /gbrain/i.test(text)) out.push(name);
  }
  return out;
}

interface Inspection {
  path: string;
  findings: Finding[];
  readState: "missing" | "invalid" | "ok";
  state: "absent" | "managed" | "modified" | "foreign";
  current: unknown;
}

function inspect(ctx: HarnessCtx, target: Target): Inspection {
  const path = join(target.root, "mcp.json");
  const receipt = readReceipt(ctx.stateDir, "cursor", target.root);
  const read = readJsonObject(path);
  const findings: Finding[] = [];
  if (read.state === "invalid") {
    findings.push({ item: ITEM_MCP, path, owner: "unknown", state: "other", detail: `mcp.json is not valid JSON (${read.error}); gbrain-dock leaves it alone` });
    return { path, findings, readState: "invalid", state: "absent", current: undefined };
  }
  const doc = read.state === "ok" ? read.value : null;
  const current = doc ? getPointer(doc, MCP_POINTER) : undefined;
  const fromReceipt = jsonState(receipt, path, MCP_POINTER);
  let state: Inspection["state"];
  if (fromReceipt === "managed" || fromReceipt === "modified") state = fromReceipt;
  else state = current === undefined ? "absent" : "foreign";
  if (state === "absent") findings.push({ item: ITEM_MCP, path, owner: "gbrain-dock", state, detail: read.state === "missing" ? "mcp.json does not exist" : "no mcpServers.gbrain entry" });
  else if (state === "foreign") findings.push({ item: ITEM_MCP, path, owner: "user", state, detail: `mcpServers.gbrain not written by gbrain-dock: ${describeEntry(current)}`, ...withMcpAddress(current) });
  else findings.push({ item: ITEM_MCP, path, owner: "gbrain-dock", state, detail: `gbrain-dock entry: ${describeEntry(current)}` });
  for (const name of lookalikes(doc, ctx.mcp.url)) {
    findings.push({ item: "mcp_other", path, owner: "user", state: "foreign", detail: `mcpServers.${name} also points at gbrain; gbrain-dock does not manage other names (remove it by hand to avoid duplicate tools)` });
  }
  return { path, findings, readState: read.state, state, current };
}

function connectionOf(state: Inspection["state"]): TargetStatus["connection"] {
  if (state === "managed") return "gbrain-dock";
  if (state === "modified") return "modified";
  if (state === "foreign") return "user";
  return "not_connected";
}

async function status(ctx: HarnessCtx, target: Target): Promise<TargetStatus> {
  const ins = inspect(ctx, target);
  const notes = [
    "Only the global MCP entry is managed (~/.cursor/mcp.json, `mcpServers.gbrain = { url, headers: { Authorization } }`, Cursor's documented remote-server shape).",
    "No brain-first instructions: Cursor has no global rules file gbrain-dock can write; run `gbrain setup cursor --instructions-only` inside a project for its .cursor/rules/gbrain-brain-first.mdc.",
  ];
  if (ins.readState === "invalid") notes.push(`${ins.path} is not valid JSON: nothing is written until it is fixed by hand.`);
  if (!ctx.mcp.token) notes.push("no MCP token stored yet: install skips the MCP entry until `gbrain-dock setup` issues one.");
  return { target, connection: ins.readState === "invalid" ? "not_connected" : connectionOf(ins.state), findings: ins.findings, verification: "mcp_only", notes };
}

async function plan(ctx: HarnessCtx, target: Target, op: Operation): Promise<Plan> {
  if (op === "remove") return planRemoveFromReceipt(ctx, target);
  const ins = inspect(ctx, target);
  const want = desiredEntry(ctx);
  const steps: Step[] = [];
  const skip = (reason: string, summary = "MCP entry not written") => steps.push({ op: "skip", item: ITEM_MCP, path: ins.path, reason, summary });

  if (!want) skip("no MCP token yet (run gbrain-dock setup first)");
  else if (ins.readState === "invalid") skip("mcp.json is not valid JSON; fix it by hand");
  else if (ins.state === "modified") skip("entry edited by hand since gbrain-dock wrote it", "MCP entry left as is");
  else if (ins.state === "managed" && jsonEqual(ins.current, want)) skip("already up to date", "MCP entry unchanged");
  else if (ins.state === "foreign" && op === "replace") steps.push(replaceOwnEntryStep(ins.path, want));
  else if (ins.state === "foreign") skip("a gbrain entry gbrain-dock did not write is present; left as is", "MCP entry left as is");
  else
    steps.push({ op: "json_set", path: ins.path, pointer: MCP_POINTER, value: want, item: ITEM_MCP, summary: ins.state === "absent" ? "add mcpServers.gbrain (HTTP)" : "update mcpServers.gbrain" });

  return { harness: "cursor", target, operation: op, steps, warnings: [] };
}

export const cursorModule: HarnessModule = {
  id: "cursor",
  label: "Cursor",
  canReplaceOwnEntry: true,
  detect(ctx) {
    const root = cursorRoot(ctx);
    return existsSync(root) ? [{ harness: "cursor", id: "default", label: "Cursor", root }] : [];
  },
  status,
  plan,
};
