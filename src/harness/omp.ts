// omp (oh-my-pi) and pi harnesses. Per agent folder gbrain-dock manages the gbrain MCP entry in mcp.json (both harnesses have an
// MCP client; pi's entry adds a long timeout and tool exposure), a gbrain extension in extensions/ (recall + session
// capture), and the brain-first rules block in AGENTS.md.
// Anything else in the folder (Orca extensions, user files) is reported and never touched.

import { m } from "../core/i18n.ts";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { planBunPath } from "../core/bun-path.ts";
import { findBlock, normalizeBody } from "../core/blocks.ts";
import { getPointer, jsonEqual, readJsonObject, readText, sha256 } from "../core/fsutil.ts";
import { blockState, fileState, findFileItem, jsonState, planRemoveFromReceipt } from "./executor.ts";
import { findForeignRulesSection, type ForeignSection } from "./omp-foreign.ts";
import { mcpEntry, renderExtension, rulesBody, type Kind, type RulesEnv } from "./omp-render.ts";
import { PI_MCP_UPDATE_HINT, piMcpEntry, probePiMcp } from "./pi-mcp.ts";
import { readReceipt, type Receipt } from "./receipts.ts";
import { replaceOwnEntryStep } from "./replaced-entry.ts";
import { BRAIN_FIRST_BLOCK_ID, ITEM_INSTRUCTIONS, ITEM_MCP, MCP_POINTER, isDir, withMcpAddress } from "./shared.ts";
import type { Finding, HarnessCtx, HarnessId, HarnessModule, ItemState, Operation, Plan, Step, Target, TargetStatus } from "./types.ts";

export { findForeignRulesSection, type ForeignSection } from "./omp-foreign.ts";
export { mcpEntry, renderExtension, rulesBody, type RulesEnv } from "./omp-render.ts";
export { piMcpEntry } from "./pi-mcp.ts";

export const EXTENSION_FILE = "gbrain-memory.ts";
/** Connection file older gbrain-dock versions wrote next to pi's extension (pi had no MCP then); replaced by mcp.json. */
export const LEGACY_CONNECTION_FILE = "gbrain-connection.json";

const ITEM = {
  mcp: ITEM_MCP,
  extension: "recall_extension",
  connection: "connection_file",
  rules: ITEM_INSTRUCTIONS,
  other: "extension",
} as const;

/** Agents that share the brain on this machine, found from their profile folders. */
export function rulesEnv(ctx: HarnessCtx): RulesEnv {
  const agentIds = [...detectOmp(ctx), ...detectPi(ctx)].map((target) => target.id.replace(/^\./, ""));
  const others: string[] = [];
  if (isDir(join(ctx.home, ".claude"))) others.push("Claude Code");
  if (isDir(join(ctx.home, ".codex"))) others.push("Codex");
  if (isDir(join(ctx.home, ".cursor"))) others.push("Cursor");
  if (isDir(join(ctx.home, ".gemini", "antigravity")) || existsSync(join(ctx.home, ".gemini", "config", "mcp_config.json"))) others.push("Antigravity");
  return { tools: [...agentIds, ...others], sessionTools: agentIds, mcpUrl: ctx.mcp.url };
}

function targetId(agentDir: string): string {
  return basename(agentDir).toLowerCase() === "agent" ? basename(dirname(agentDir)) : basename(agentDir);
}

function makeTarget(harness: HarnessId, root: string, extra: Record<string, unknown> = {}): Target {
  const id = targetId(root);
  return { harness, id, label: `${harness === "omp" ? "omp" : "pi"} ${id}`, root, meta: { kind: harness, ...extra } };
}

function detectOmp(ctx: HarnessCtx): Target[] {
  const out: Target[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(ctx.home);
  } catch {
    // home not listable: only PI_CODING_AGENT_DIR is considered
    names = [];
  }
  for (const name of names.filter((entry) => /^\.omp[\w.-]*$/i.test(entry)).sort()) {
    const root = join(ctx.home, name, "agent");
    if (isDir(root)) out.push(makeTarget("omp", root));
  }
  const envDir = ctx.isolated ? undefined : ctx.env.PI_CODING_AGENT_DIR;
  // A variable pointing into a ~/.pi* profile belongs to pi (detectPi); any other folder stays with omp.
  if (envDir && isDir(envDir) && !isPiProfileAgentDir(ctx, envDir) && !out.some((target) => target.root.toLowerCase() === envDir.replace(/[\\/]+$/, "").toLowerCase())) {
    out.push(makeTarget("omp", envDir.replace(/[\\/]+$/, ""), { fromEnv: "PI_CODING_AGENT_DIR" }));
  }
  return out;
}

/** Folder names of pi profiles in the home folder: ~/.pi and ~/.pi-work style siblings (not ~/.pip, ~/.pixi). */
const PI_PROFILE_NAME = /^\.pi(?:[-_.][\w.-]*)?$/i;

function isPiProfileAgentDir(ctx: HarnessCtx, dir: string): boolean {
  const root = dir.replace(/[\\/]+$/, "");
  const normalized = (path: string) => path.replace(/\\/g, "/").toLowerCase();
  const wanted = normalized(root);
  return listHome(ctx).some((name) => PI_PROFILE_NAME.test(name) && normalized(join(ctx.home, name, "agent")) === wanted);
}

function listHome(ctx: HarnessCtx): string[] {
  try {
    return readdirSync(ctx.home);
  } catch {
    // home not listable: no profile folders can be found by name
    return [];
  }
}

/** ~/.pi/agent and the agent folder of every ~/.pi-NAME profile; PI_CODING_AGENT_DIR (also `pi --agent-dir`) when it points at one of them. */
function detectPi(ctx: HarnessCtx): Target[] {
  const out: Target[] = [];
  for (const name of listHome(ctx).filter((entry) => PI_PROFILE_NAME.test(entry)).sort()) {
    const root = join(ctx.home, name, "agent");
    if (isDir(root)) out.push(makeTarget("pi", root));
  }
  const envDir = ctx.isolated ? undefined : ctx.env.PI_CODING_AGENT_DIR;
  if (envDir && isDir(envDir) && isPiProfileAgentDir(ctx, envDir)) {
    const root = envDir.replace(/[\\/]+$/, "");
    const known = out.find((target) => target.root.replace(/\\/g, "/").toLowerCase() === root.replace(/\\/g, "/").toLowerCase());
    if (known) known.meta = { ...known.meta, fromEnv: "PI_CODING_AGENT_DIR" };
  }
  return out;
}

interface ExtFile {
  path: string;
  name: string;
  content: string;
}

function listExtensions(dir: string): ExtFile[] {
  const out: ExtFile[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    // no extensions folder yet
    return out;
  }
  for (const name of names.sort()) {
    const path = join(dir, name);
    if (/\.(ts|js|mjs|mts)$/i.test(name) && !isDir(path)) out.push({ path, name, content: readText(path) ?? "" });
    else if (isDir(path)) {
      for (const indexName of ["index.ts", "index.js"]) {
        const indexPath = join(path, indexName);
        if (existsSync(indexPath)) out.push({ path: indexPath, name: `${name}/${indexName}`, content: readText(indexPath) ?? "" });
      }
    }
  }
  return out;
}

interface Inspection {
  kind: Kind;
  receipt: Receipt | null;
  mcpPath: string;
  agentsPath: string;
  extDir: string;
  connectionPath: string;
  /** Where the managed extension lives (receipt path, or the default name). */
  extensionPath: string;
  desiredExtension: string;
  desiredRules: string;
  extensions: { file: ExtFile; owner: Finding["owner"]; state: ItemState }[];
  foreignExtensions: ExtFile[];
  mcp: { state: ItemState; current: unknown };
  connection: { state: ItemState };
  rules: { state: ItemState; foreign: ForeignSection | null };
}

function classifyExtensions(receipt: Receipt | null, extDir: string): Pick<Inspection, "extensions" | "foreignExtensions"> {
  const extensions: Inspection["extensions"] = [];
  const foreignExtensions: ExtFile[] = [];
  for (const file of listExtensions(extDir)) {
    const isManaged = !!findFileItem(receipt, file.path);
    if (isManaged) {
      extensions.push({ file, owner: "gbrain-dock", state: fileState(receipt, file.path) ?? "managed" });
    } else if (/^orca-/i.test(file.name)) {
      extensions.push({ file, owner: "orca", state: "other" });
    } else if (/gbrain/i.test(file.content)) {
      extensions.push({ file, owner: "user", state: "foreign" });
      foreignExtensions.push(file);
    } else {
      extensions.push({ file, owner: "unknown", state: "other" });
    }
  }
  return { extensions, foreignExtensions };
}

function inspectMcp(receipt: Receipt | null, mcpPath: string): Inspection["mcp"] {
  const read = readJsonObject(mcpPath);
  const current = read.state === "ok" ? getPointer(read.value, MCP_POINTER) : undefined;
  const recordedState = jsonState(receipt, mcpPath, MCP_POINTER);
  return { state: recordedState ?? (current === undefined ? "absent" : "foreign"), current };
}

function inspectRules(receipt: Receipt | null, agentsPath: string, desiredRules: string): Inspection["rules"] {
  const agentsText = readText(agentsPath);
  let rulesState = blockState(receipt, agentsPath, BRAIN_FIRST_BLOCK_ID);
  if (rulesState === null) {
    const found = agentsText === null ? null : findBlock(agentsText, BRAIN_FIRST_BLOCK_ID, "html");
    rulesState = !found ? "absent" : normalizeBody(found.body) === normalizeBody(desiredRules) ? "managed" : "modified";
  }
  return { state: rulesState, foreign: agentsText === null ? null : findForeignRulesSection(agentsText) };
}

function inspect(ctx: HarnessCtx, target: Target): Inspection {
  const kind: Kind = target.harness === "pi" ? "pi" : "omp";
  const receipt = readReceipt(ctx.stateDir, target.harness, target.root);
  const root = target.root;
  const extDir = join(root, "extensions");
  const mcpPath = join(root, "mcp.json");
  const agentsPath = join(root, "AGENTS.md");
  const connectionPath = join(extDir, LEGACY_CONNECTION_FILE);
  const recorded = receipt?.items.find((item) => item.kind === "file" && item.item === ITEM.extension);
  const extensionPath = recorded && recorded.kind === "file" ? recorded.path : join(extDir, EXTENSION_FILE);
  const mcp = inspectMcp(receipt, mcpPath);
  // The sidecar older gbrain-dock versions wrote for pi: only a receipt-managed one counts (and is removed by the next install).
  const connection: Inspection["connection"] = { state: kind === "pi" ? (fileState(receipt, connectionPath) ?? "absent") : "absent" };
  const desiredRules = rulesBody(kind, ctx.config, rulesEnv(ctx));
  return {
    kind,
    receipt,
    mcpPath,
    agentsPath,
    extDir,
    connectionPath,
    extensionPath,
    desiredExtension: renderExtension(kind, ctx.config, ctx.stateDir),
    desiredRules,
    ...classifyExtensions(receipt, extDir),
    mcp,
    connection,
    rules: inspectRules(receipt, agentsPath, desiredRules),
  };
}

function connectionOf(states: ItemState[]): TargetStatus["connection"] {
  const present = states.filter((s) => s !== "absent" && s !== "other");
  if (!present.length) return "not_connected";
  if (present.includes("modified")) return "modified";
  if (present.every((s) => s === "managed")) return "gbrain-dock";
  if (present.every((s) => s === "foreign")) return "user";
  return "mixed";
}

async function status(ctx: HarnessCtx, target: Target): Promise<TargetStatus> {
  const inspection = inspect(ctx, target);
  const findings: Finding[] = [];
  const notes: string[] = [];

  let mcpDetail: string | undefined;
  if (inspection.mcp.state === "managed" && ctx.mcp.token && !jsonEqual(inspection.mcp.current, entryFor(inspection.kind, ctx.mcp.url, ctx.mcp.token))) mcpDetail = "update available (url, token or exposure changed): run harness install";
  if (inspection.mcp.state === "foreign") mcpDetail = "gbrain entry not written by gbrain-dock: left alone";
  if (inspection.mcp.state === "modified") mcpDetail = "edited by hand since gbrain-dock wrote it: left alone";
  findings.push({ item: ITEM.mcp, path: inspection.mcpPath, owner: inspection.mcp.state === "foreign" ? "user" : inspection.mcp.state === "absent" ? "unknown" : "gbrain-dock", state: inspection.mcp.state, detail: mcpDetail, ...(inspection.mcp.state === "foreign" ? withMcpAddress(inspection.mcp.current) : {}) });
  if (inspection.connection.state !== "absent") {
    findings.push({ item: ITEM.connection, path: inspection.connectionPath, owner: "gbrain-dock", state: inspection.connection.state, detail: "old pi connection file: removed by the next harness install (the extension reads mcp.json now)" });
  }

  const managedExtension = inspection.extensions.find((extension) => extension.owner === "gbrain-dock" && extension.file.path.toLowerCase() === inspection.extensionPath.toLowerCase());
  if (!managedExtension) {
    const recorded = fileState(inspection.receipt, inspection.extensionPath);
    if (!inspection.foreignExtensions.length || recorded) findings.push({ item: ITEM.extension, path: inspection.extensionPath, owner: recorded ? "gbrain-dock" : "unknown", state: recorded ?? "absent" });
  }
  for (const extension of inspection.extensions) {
    if (extension.file.path.toLowerCase() === inspection.connectionPath.toLowerCase()) continue;
    let detail: string | undefined;
    if (extension.owner === "gbrain-dock" && extension.state === "managed" && sha256(extension.file.content) !== sha256(inspection.desiredExtension)) detail = "update available: run harness install";
    if (extension.owner === "gbrain-dock" && extension.state === "modified") detail = "edited by hand since gbrain-dock wrote it: left alone";
    if (extension.state === "foreign") detail = "gbrain extension not written by gbrain-dock: left alone";
    const findingItem = extension.owner === "gbrain-dock" || extension.state === "foreign" ? ITEM.extension : ITEM.other;
    findings.push({ item: findingItem, path: extension.file.path, owner: extension.owner, state: extension.state, detail });
  }

  if (inspection.rules.foreign && inspection.rules.state === "absent") {
    findings.push({ item: ITEM.rules, path: inspection.agentsPath, owner: "user", state: "foreign", detail: `section "${inspection.rules.foreign.heading}" outside gbrain-dock markers: left alone` });
  } else {
    let detail: string | undefined;
    const record = inspection.receipt?.items.find((item) => item.kind === "block" && item.id === BRAIN_FIRST_BLOCK_ID);
    if (inspection.rules.state === "managed" && record && record.kind === "block" && record.sha256 !== sha256(normalizeBody(inspection.desiredRules))) detail = "update available: run harness install";
    if (inspection.rules.state === "modified") detail = record ? "edited by hand since gbrain-dock wrote it: left alone" : "gbrain-dock markers without a receipt";
    if (inspection.rules.foreign && inspection.rules.state !== "absent") notes.push(`AGENTS.md also has a gbrain section outside gbrain-dock markers ("${inspection.rules.foreign.heading}")`);
    findings.push({ item: ITEM.rules, path: inspection.agentsPath, owner: inspection.rules.state === "absent" ? "unknown" : "gbrain-dock", state: inspection.rules.state, detail });
  }

  const gbrainStates = findings.filter((finding) => finding.item !== ITEM.other).map((finding) => finding.state);
  if (ctx.mcp.token === null) notes.push("no MCP token stored yet: run gbrain-dock setup --apply first");
  if (inspection.foreignExtensions.length > 1) notes.push(`${inspection.foreignExtensions.length} gbrain extensions not written by gbrain-dock: recall may run more than once per prompt`);
  if (inspection.kind === "omp") {
    notes.push("format checked against the installed @oh-my-pi/pi-coding-agent extension API (before_agent_start reason/agent.kind, session_stop, setLabel) and user-level mcp.json discovery");
  } else {
    const support = await probePiMcp();
    if (support === "unsupported") notes.push(PI_MCP_UPDATE_HINT);
    notes.push("pi connects to gbrain through its built-in MCP client (mcp.json, tools mcp__gbrain__*; ~10 tools direct, the rest via tool_search); the extension only adds recall and session capture and reads the connection from the same mcp.json");
    notes.push("pi extension API differs from omp (no session_stop, no before_agent_start reason, no subagents, setLabel labels entries): a pi-specific template uses before_agent_start + agent_settled, checked against the installed @earendil-works/pi-coding-agent types");
  }
  return { target, connection: connectionOf(gbrainStates), findings, verification: VERIFICATION[inspection.kind], notes };
}

const VERIFICATION: Record<Kind, TargetStatus["verification"]> = { omp: "verified", pi: "verified" };


function entryFor(kind: Kind, url: string, token: string): unknown {
  return kind === "pi" ? piMcpEntry(url, token) : mcpEntry(url, token);
}

function mcpStep(ctx: HarnessCtx, inspection: Inspection, op: Operation): Step {
  const token = ctx.mcp.token;
  const path = inspection.mcpPath;
  if (token === null) return { op: "skip", item: ITEM.mcp, path, reason: m("harness-plan.noTokenOmp"), summary: "gbrain MCP entry not written" };
  if (inspection.mcp.state === "foreign" && op === "replace") return replaceOwnEntryStep(path, entryFor(inspection.kind, ctx.mcp.url, token));
  if (inspection.mcp.state === "foreign") return { op: "skip", item: ITEM.mcp, path, reason: m("harness-plan.foreignEntry"), summary: "existing gbrain MCP entry left alone" };
  if (inspection.mcp.state === "modified") return { op: "skip", item: ITEM.mcp, path, reason: m("harness-plan.editedSince"), summary: "gbrain MCP entry left alone" };
  const entry = entryFor(inspection.kind, ctx.mcp.url, token);
  if (inspection.mcp.state === "managed" && jsonEqual(inspection.mcp.current, entry)) return { op: "skip", item: ITEM.mcp, path, isAlreadyInPlace: true, reason: m("harness-plan.alreadyInPlace"), summary: "gbrain MCP entry already in place" };
  return { op: "json_set", path, pointer: MCP_POINTER, value: entry, item: ITEM.mcp, summary: "set mcpServers.gbrain to the local gbrain HTTP server" };
}

function extensionStep(inspection: Inspection): Step {
  if (inspection.foreignExtensions.length) {
    return {
      op: "skip",
      item: ITEM.extension,
      path: inspection.foreignExtensions[0].path,
      reason: m("harness-plan.foreignExtension", { names: inspection.foreignExtensions.map((file) => file.name).join(", ") }),
      summary: "managed extension not added (it would recall twice per prompt)",
    };
  }
  const extensionState = fileState(inspection.receipt, inspection.extensionPath);
  if (extensionState === "modified") {
    return { op: "skip", item: ITEM.extension, path: inspection.extensionPath, reason: m("harness-plan.editedSince"), summary: "managed extension left alone" };
  }
  if (extensionState === "managed" && readText(inspection.extensionPath) === inspection.desiredExtension) {
    return { op: "skip", item: ITEM.extension, path: inspection.extensionPath, isAlreadyInPlace: true, reason: m("harness-plan.alreadyInPlace"), summary: "managed extension already in place" };
  }
  const summary = "write the gbrain extension (recall + session capture)";
  return { op: "file_write", path: inspection.extensionPath, content: inspection.desiredExtension, item: ITEM.extension, summary };
}

function rulesStep(inspection: Inspection): Step {
  const path = inspection.agentsPath;
  if (inspection.rules.state === "modified") return { op: "skip", item: ITEM.rules, path, reason: m("harness-plan.blockEdited"), summary: "rules block left alone" };
  const record = inspection.receipt?.items.find((item) => item.kind === "block" && item.id === BRAIN_FIRST_BLOCK_ID);
  if (inspection.rules.state === "managed" && record?.kind === "block" && record.sha256 === sha256(normalizeBody(inspection.desiredRules))) return { op: "skip", item: ITEM.rules, path, isAlreadyInPlace: true, reason: m("harness-plan.alreadyInPlace"), summary: "rules block already in place" };
  if (inspection.rules.state === "absent" && inspection.rules.foreign) {
    return { op: "skip", item: ITEM.rules, path, reason: m("harness-plan.foreignSection", { heading: inspection.rules.foreign.heading }), summary: "existing gbrain rules left alone" };
  }
  return { op: "block_upsert", path, id: BRAIN_FIRST_BLOCK_ID, style: "html", body: inspection.desiredRules, item: ITEM.rules, summary: "add the brain-first rules block to AGENTS.md" };
}

function planInstall(ctx: HarnessCtx, target: Target, op: Operation): Plan {
  const inspection = inspect(ctx, target);
  const steps = [mcpStep(ctx, inspection, op), extensionStep(inspection), rulesStep(inspection)];
  // The connection file of older gbrain-dock versions goes away (an unchanged one) now that the extension reads mcp.json.
  if (inspection.connection.state !== "absent") steps.push({ op: "file_remove", path: inspection.connectionPath, item: ITEM.connection, summary: "remove the old pi connection file (the extension reads mcp.json now)" });
  return { harness: target.harness, target, operation: op, steps, warnings: [] };
}

function makeModule(id: "omp" | "pi", label: string, detect: (ctx: HarnessCtx) => Target[]): HarnessModule {
  return {
    id,
    label,
    detect,
    mcpFile: (target) => ({ kind: "json", path: join(target.root, "mcp.json") }),
    canReplaceOwnEntry: true,
    status,
    plan: async (ctx, target, op) => {
      if (op === "remove") return planRemoveFromReceipt(ctx, target);
      const plan = planInstall(ctx, target, op);
      if (id === "pi" && (await probePiMcp()) === "unsupported") plan.warnings.push(PI_MCP_UPDATE_HINT);
      // omp starts through a `#!/usr/bin/env bun` shim (pi's is `env node`): without bun on PATH it cannot launch (macOS, Linux).
      const bunPlan = id === "omp" ? await planBunPath(ctx) : null;
      if (bunPlan?.reason === "not_supported" && bunPlan.manual) plan.warnings.push(`${label} needs bun on PATH: ${bunPlan.manual}`);
      return plan;
    },
  };
}

export const ompModule = makeModule("omp", "omp (oh-my-pi)", detectOmp);
export const piModule = makeModule("pi", "pi", detectPi);
