// omp (oh-my-pi) and pi harnesses. Per agent folder gbrain-dock manages the gbrain MCP entry in mcp.json (omp only; pi gets a
// connection sidecar instead), a gbrain extension in extensions/, and the brain-first rules block in AGENTS.md.
// Anything else in the folder (Orca extensions, user files) is reported and never touched.

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { findBlock, normalizeBody } from "../core/blocks.ts";
import { getPointer, jsonEqual, readJsonObject, readText, sha256 } from "../core/fsutil.ts";
import { blockState, fileState, findFileItem, jsonState, planRemoveFromReceipt } from "./executor.ts";
import { findForeignRulesSection, type ForeignSection } from "./omp-foreign.ts";
import { mcpEntry, renderConnection, renderExtension, rulesBody, type Kind, type RulesEnv } from "./omp-render.ts";
import { readReceipt, type Receipt } from "./receipts.ts";
import { BRAIN_FIRST_BLOCK_ID, ITEM_INSTRUCTIONS, ITEM_MCP, MCP_POINTER, isDir } from "./shared.ts";
import type { Finding, HarnessCtx, HarnessId, HarnessModule, ItemState, Operation, Plan, Step, Target, TargetStatus } from "./types.ts";

export { findForeignRulesSection, type ForeignSection } from "./omp-foreign.ts";
export { mcpEntry, renderConnection, renderExtension, rulesBody, type RulesEnv } from "./omp-render.ts";

export const EXTENSION_FILE = "gbrain-memory.ts";
export const CONNECTION_FILE = "gbrain-connection.json";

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
  if (envDir && isDir(envDir) && !out.some((target) => target.root.toLowerCase() === envDir.replace(/[\\/]+$/, "").toLowerCase())) {
    out.push(makeTarget("omp", envDir.replace(/[\\/]+$/, ""), { fromEnv: "PI_CODING_AGENT_DIR" }));
  }
  return out;
}

function detectPi(ctx: HarnessCtx): Target[] {
  const root = join(ctx.home, ".pi", "agent");
  return isDir(root) ? [makeTarget("pi", root)] : [];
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
  const connectionPath = join(extDir, CONNECTION_FILE);
  const recorded = receipt?.items.find((item) => item.kind === "file" && item.item === ITEM.extension);
  const extensionPath = recorded && recorded.kind === "file" ? recorded.path : join(extDir, EXTENSION_FILE);
  const mcp: Inspection["mcp"] = kind === "omp" ? inspectMcp(receipt, mcpPath) : { state: "absent", current: undefined };
  const connection: Inspection["connection"] = { state: kind === "pi" ? (fileState(receipt, connectionPath) ?? (existsSync(connectionPath) ? "foreign" : "absent")) : "absent" };
  const desiredRules = rulesBody(kind, ctx.config, rulesEnv(ctx));
  return {
    kind,
    receipt,
    mcpPath,
    agentsPath,
    extDir,
    connectionPath,
    extensionPath,
    desiredExtension: renderExtension(kind, ctx.config),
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

  if (inspection.kind === "omp") {
    let detail: string | undefined;
    if (inspection.mcp.state === "managed" && ctx.mcp.token && !jsonEqual(inspection.mcp.current, mcpEntry(ctx.mcp.url, ctx.mcp.token))) detail = "update available (url or token changed): run harness install";
    if (inspection.mcp.state === "foreign") detail = "gbrain entry not written by gbrain-dock: left alone";
    if (inspection.mcp.state === "modified") detail = "edited by hand since gbrain-dock wrote it: left alone";
    findings.push({ item: ITEM.mcp, path: inspection.mcpPath, owner: inspection.mcp.state === "foreign" ? "user" : inspection.mcp.state === "absent" ? "unknown" : "gbrain-dock", state: inspection.mcp.state, detail });
  } else {
    let detail: string | undefined;
    if (inspection.connection.state === "foreign") detail = "not written by gbrain-dock: left alone";
    if (inspection.connection.state === "managed" && ctx.mcp.token && readText(inspection.connectionPath) !== renderConnection(ctx.mcp.url, ctx.mcp.token)) detail = "update available (url or token changed): run harness install";
    findings.push({ item: ITEM.connection, path: inspection.connectionPath, owner: inspection.connection.state === "foreign" ? "user" : inspection.connection.state === "absent" ? "unknown" : "gbrain-dock", state: inspection.connection.state, detail });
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
    notes.push("pi has no MCP client: no mcp.json is written; the extension reads its connection from extensions/gbrain-connection.json and registers gbrain_query/gbrain_get_page/gbrain_remember/gbrain_capture tools");
    notes.push("pi extension API differs from omp (no session_stop, no before_agent_start reason, no subagents, setLabel labels entries): a pi-specific template uses before_agent_start + agent_settled, checked against the installed @earendil-works/pi-coding-agent types");
  }
  return { target, connection: connectionOf(gbrainStates), findings, verification: VERIFICATION[inspection.kind], notes };
}

const VERIFICATION: Record<Kind, TargetStatus["verification"]> = { omp: "verified", pi: "verified" };

const FOREIGN_HINT = "not written by gbrain-dock; left alone";
const NO_TOKEN = "no MCP token yet: run gbrain-dock setup --apply first";
/** A managed item identical to what gbrain-dock would write: nothing to do, so the profile counts as connected. */
const UP_TO_DATE = "already in place";

function mcpStep(ctx: HarnessCtx, inspection: Inspection): Step {
  const token = ctx.mcp.token;
  const path = inspection.mcpPath;
  if (token === null) return { op: "skip", item: ITEM.mcp, path, reason: NO_TOKEN, summary: "gbrain MCP entry not written" };
  if (inspection.mcp.state === "foreign") return { op: "skip", item: ITEM.mcp, path, reason: `existing mcpServers.gbrain ${FOREIGN_HINT}`, summary: "existing gbrain MCP entry left alone" };
  if (inspection.mcp.state === "modified") return { op: "skip", item: ITEM.mcp, path, reason: "edited by hand since gbrain-dock wrote it", summary: "gbrain MCP entry left alone" };
  if (inspection.mcp.state === "managed" && jsonEqual(inspection.mcp.current, mcpEntry(ctx.mcp.url, token))) return { op: "skip", item: ITEM.mcp, path, reason: UP_TO_DATE, summary: "gbrain MCP entry already in place" };
  return { op: "json_set", path, pointer: MCP_POINTER, value: mcpEntry(ctx.mcp.url, token), item: ITEM.mcp, summary: "set mcpServers.gbrain to the local gbrain HTTP server" };
}

function connectionStep(ctx: HarnessCtx, inspection: Inspection): Step {
  const token = ctx.mcp.token;
  const path = inspection.connectionPath;
  if (token === null) return { op: "skip", item: ITEM.connection, path, reason: NO_TOKEN, summary: "gbrain connection file not written" };
  if (inspection.connection.state === "foreign") return { op: "skip", item: ITEM.connection, path, reason: `${CONNECTION_FILE} ${FOREIGN_HINT}`, summary: "existing connection file left alone" };
  if (inspection.connection.state === "modified") return { op: "skip", item: ITEM.connection, path, reason: "edited by hand since gbrain-dock wrote it", summary: "connection file left alone" };
  if (inspection.connection.state === "managed" && readText(path) === renderConnection(ctx.mcp.url, token)) return { op: "skip", item: ITEM.connection, path, reason: UP_TO_DATE, summary: "connection file already in place" };
  return { op: "file_write", path, content: renderConnection(ctx.mcp.url, token), item: ITEM.connection, summary: "write the gbrain connection the pi extension reads (pi has no MCP)" };
}

function extensionStep(inspection: Inspection): Step {
  if (inspection.foreignExtensions.length) {
    return {
      op: "skip",
      item: ITEM.extension,
      path: inspection.foreignExtensions[0].path,
      reason: `gbrain extension ${inspection.foreignExtensions.map((file) => file.name).join(", ")} ${FOREIGN_HINT}`,
      summary: "managed extension not added (it would recall twice per prompt)",
    };
  }
  const extensionState = fileState(inspection.receipt, inspection.extensionPath);
  if (extensionState === "modified") {
    return { op: "skip", item: ITEM.extension, path: inspection.extensionPath, reason: "edited by hand since gbrain-dock wrote it", summary: "managed extension left alone" };
  }
  if (extensionState === "managed" && readText(inspection.extensionPath) === inspection.desiredExtension) {
    return { op: "skip", item: ITEM.extension, path: inspection.extensionPath, reason: UP_TO_DATE, summary: "managed extension already in place" };
  }
  const summary = inspection.kind === "omp" ? "write the gbrain extension (recall + session capture)" : "write the gbrain extension (recall, session capture, gbrain tools)";
  return { op: "file_write", path: inspection.extensionPath, content: inspection.desiredExtension, item: ITEM.extension, summary };
}

function rulesStep(inspection: Inspection): Step {
  const path = inspection.agentsPath;
  if (inspection.rules.state === "modified") return { op: "skip", item: ITEM.rules, path, reason: "gbrain-dock block edited by hand", summary: "rules block left alone" };
  const record = inspection.receipt?.items.find((item) => item.kind === "block" && item.id === BRAIN_FIRST_BLOCK_ID);
  if (inspection.rules.state === "managed" && record?.kind === "block" && record.sha256 === sha256(normalizeBody(inspection.desiredRules))) return { op: "skip", item: ITEM.rules, path, reason: UP_TO_DATE, summary: "rules block already in place" };
  if (inspection.rules.state === "absent" && inspection.rules.foreign) {
    return { op: "skip", item: ITEM.rules, path, reason: `gbrain section "${inspection.rules.foreign.heading}" ${FOREIGN_HINT}`, summary: "existing gbrain rules left alone" };
  }
  return { op: "block_upsert", path, id: BRAIN_FIRST_BLOCK_ID, style: "html", body: inspection.desiredRules, item: ITEM.rules, summary: "add the brain-first rules block to AGENTS.md" };
}

function planInstall(ctx: HarnessCtx, target: Target): Plan {
  const inspection = inspect(ctx, target);
  const steps = [inspection.kind === "omp" ? mcpStep(ctx, inspection) : connectionStep(ctx, inspection), extensionStep(inspection), rulesStep(inspection)];
  return { harness: target.harness, target, operation: "install", steps, warnings: [] };
}

function makeModule(id: "omp" | "pi", label: string, detect: (ctx: HarnessCtx) => Target[]): HarnessModule {
  return {
    id,
    label,
    detect,
    status,
    plan: async (ctx, target, op) => (op === "remove" ? planRemoveFromReceipt(ctx, target) : planInstall(ctx, target)),
  };
}

export const ompModule = makeModule("omp", "omp (oh-my-pi)", detectOmp);
export const piModule = makeModule("pi", "pi", detectPi);
