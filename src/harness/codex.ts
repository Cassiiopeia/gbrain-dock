import { toLanguage } from "../core/i18n.ts";
// Codex harness: [mcp_servers.gbrain] as a hash-marker block in $CODEX_HOME/config.toml (inline bearer header, the shape
// codex-cli 0.172.0 reads as streamable_http), plus the brain-first block in AGENTS.md. Each config change is simulated
// first and refused unless the result parses with exactly one gbrain table. Hooks are only read (Codex on Windows cannot run gbrain's).

import { gbrainLauncher } from "./claude-profile.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findBlock, normalizeBody, upsertBlock } from "../core/blocks.ts";
import { readJsonObject, readText } from "../core/fsutil.ts";
import { codexPaths, codexTargets, type CodexPaths } from "./codex-profile.ts";
import { blockState, planRemoveFromReceipt } from "./executor.ts";
import { readReceipt, type Receipt } from "./receipts.ts";
import { BRAIN_FIRST_BLOCK_ID, GBRAIN_BRAIN_FIRST_BEGIN, ITEM_INSTRUCTIONS, ITEM_MCP, MCP_SERVER_NAME, TEAM_ENTRY_PREFIX, bearerValue, withMcpAddress } from "./shared.ts";
import { settingsGuideSteps } from "./settings-guide.ts";
import type { Finding, HarnessCtx, HarnessModule, Operation, Plan, Step, Target, TargetStatus } from "./types.ts";
import { errorMessage } from "../core/errors.ts";

export const MCP_BLOCK_ID = "mcp";
const GBRAIN_BOOTSTRAP_BEGIN = "# gbrain:bootstrap-harness-v1 begin";
const GBRAIN_SETUP_COMMENT = /^#\s*gbrain setup \(gbrain\)/;
const GBRAIN_RECEIPT = ".gbrain-connection-codex-gbrain.json";

const NAME = `(?:${MCP_SERVER_NAME}|"${MCP_SERVER_NAME}"|'${MCP_SERVER_NAME}')`;
const HEADER = `[ \\t]*mcp_servers[ \\t]*\\.[ \\t]*${NAME}[ \\t]*`;
/** `[mcp_servers.gbrain]` header lines (bare or quoted key). */
const HEADER_LINE = new RegExp(`^\\[${HEADER}\\][ \\t]*(?:#.*)?$`, "gm");

export function tomlString(text: string): string {
  return JSON.stringify(text);
}

export function mcpBlockBody(url: string, token: string): string {
  return [`[mcp_servers.${MCP_SERVER_NAME}]`, `url = ${tomlString(url)}`, `http_headers = { Authorization = ${tomlString(bearerValue(token))} }`].join("\n");
}

export type TomlRead = { state: "missing" } | { state: "invalid"; error: string } | { state: "ok"; text: string; value: Record<string, unknown> };

export function parseToml(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    return { ok: true, value: Bun.TOML.parse(text) as Record<string, unknown> };
  } catch (e) {
    // invalid TOML is a normal outcome here; callers report it and never write the file
    return { ok: false, error: errorMessage(e) };
  }
}

export function readToml(path: string): TomlRead {
  const text = readText(path);
  if (text === null) return { state: "missing" };
  const parsed = parseToml(text.replace(/^﻿/, ""));
  return parsed.ok ? { state: "ok", text, value: parsed.value } : { state: "invalid", error: parsed.error };
}

export function countServerHeaders(text: string): number {
  return [...text.matchAll(HEADER_LINE)].length;
}

function serverOf(doc: Record<string, unknown> | null): Record<string, unknown> | undefined {
  const servers = doc?.mcp_servers;
  if (!servers || typeof servers !== "object") return undefined;
  const server = (servers as Record<string, unknown>)[MCP_SERVER_NAME];
  return server && typeof server === "object" ? (server as Record<string, unknown>) : undefined;
}

/** True when the table has no keys except Codex's own `tools` settings. */
function isToolsOnly(server: Record<string, unknown> | undefined): boolean {
  return !!server && Object.keys(server).every((key) => key === "tools");
}

/** The config text with gbrain-dock's block cut out (to see what is there besides it). */
function withoutDockBlock(text: string): string {
  const found = findBlock(text, MCP_BLOCK_ID, "hash");
  return found ? text.slice(0, found.start) + text.slice(found.end) : text;
}

/** What config.toml would hold after the step: same algorithm as the executor's block_upsert. */
export function simulateUpsert(text: string, body: string): string {
  return upsertBlock(text, MCP_BLOCK_ID, "hash", body);
}

/** Error text when the simulated config is not valid TOML with exactly one gbrain table pointing at url; null when fine. */
export function checkResult(text: string, url: string): string | null {
  const parsed = parseToml(text);
  if (!parsed.ok) return `the result would not be valid TOML (${parsed.error})`;
  const headerCount = countServerHeaders(text);
  if (headerCount !== 1) return `the result would define [mcp_servers.${MCP_SERVER_NAME}] ${headerCount} times`;
  if (serverOf(parsed.value)?.url !== url) return `the result would not point [mcp_servers.${MCP_SERVER_NAME}] at ${url}`;
  return null;
}

function describeServer(server: Record<string, unknown> | undefined): string {
  if (!server) return "none";
  if (typeof server.url === "string") {
    const auth = server.http_headers ? "inline header" : server.bearer_token_env_var ? `env ${String(server.bearer_token_env_var)}` : server.bearer_token ? "inline bearer_token" : "no auth";
    return `HTTP ${server.url} (${auth})`;
  }
  if (typeof server.command === "string") return `stdio ${server.command}`;
  return "unknown shape";
}

/** Other mcp_servers entries that also look like gbrain (another name, same server). */
function gbrainLookalikes(doc: Record<string, unknown> | null, url: string): string[] {
  const servers = doc?.mcp_servers;
  if (!servers || typeof servers !== "object") return [];
  const out: string[] = [];
  for (const [name, entry] of Object.entries(servers as Record<string, unknown>)) {
    if (name === MCP_SERVER_NAME || name.startsWith(TEAM_ENTRY_PREFIX) || !entry || typeof entry !== "object") continue;
    const server = entry as Record<string, unknown>;
    const text = `${String(server.url ?? "")} ${String(server.command ?? "")} ${Array.isArray(server.args) ? server.args.join(" ") : ""}`;
    if (server.url === url || /gbrain/i.test(text)) out.push(name);
  }
  return out;
}

type McpKind = "absent" | "managed" | "modified" | "foreign" | "official" | "invalid";

interface Inspection {
  paths: CodexPaths;
  findings: Finding[];
  config: TomlRead;
  /** State of the gbrain MCP table. */
  mcp: McpKind;
  /** gbrain-dock's block state (from the receipt, or "managed" for an unreceipted block equal to the desired one). */
  dockBlock: "absent" | "managed" | "modified";
  hasOfficialInstructions: boolean;
  dockInstructions: "absent" | "managed" | "modified";
  hasOfficialRunInReceipt: boolean;
}

function hookOwner(command: string): "orca" | "gbrain" | "user" {
  if (/[\\/]\.orca[\\/]|orca/i.test(command)) return "orca";
  if (/gbrain/i.test(command)) return "gbrain";
  return "user";
}

function hookFindings(path: string): Finding[] {
  const read = readJsonObject(path);
  if (read.state === "missing") return [];
  if (read.state === "invalid") return [{ item: "hooks", path, owner: "unknown", state: "other", detail: `not valid JSON (${read.error}); read only, never rewritten` }];
  const counts = { orca: 0, gbrain: 0, user: 0 };
  const events = (read.value.hooks ?? {}) as Record<string, unknown>;
  for (const groups of Object.values(events)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const hooks = (group as { hooks?: unknown })?.hooks;
      if (!Array.isArray(hooks)) continue;
      for (const hook of hooks) counts[hookOwner(String((hook as { command?: unknown })?.command ?? ""))]++;
    }
  }
  const out: Finding[] = [];
  if (counts.gbrain) out.push({ item: "hooks", path, owner: "gbrain", state: "official", detail: `${counts.gbrain} gbrain hook(s) from gbrain setup/bootstrap: left to gbrain` });
  if (counts.orca) out.push({ item: "hooks_other", path, owner: "orca", state: "other", detail: `${counts.orca} Orca hook(s): never touched` });
  if (counts.user) out.push({ item: "hooks_other", path, owner: "user", state: "other", detail: `${counts.user} other hook(s): never touched` });
  return out;
}

/** gbrain-dock's own block in config.toml; adds its finding when present. */
function inspectDockBlock(ctx: HarnessCtx, receipt: Receipt | null, paths: CodexPaths, text: string, findings: Finding[]): Inspection["dockBlock"] {
  const fromReceipt = blockState(receipt, paths.config, MCP_BLOCK_ID);
  const block = findBlock(text, MCP_BLOCK_ID, "hash");
  let dockBlock: Inspection["dockBlock"] = "absent";
  if (fromReceipt === "managed" || fromReceipt === "modified") dockBlock = fromReceipt;
  else if (block) {
    const want = ctx.mcp.token ? mcpBlockBody(ctx.mcp.url, ctx.mcp.token) : null;
    dockBlock = want && normalizeBody(block.body) === normalizeBody(want) ? "managed" : "modified";
  }
  if (dockBlock !== "absent") {
    const parsedBlock = block ? parseToml(block.body) : null;
    const server = parsedBlock?.ok ? serverOf(parsedBlock.value) : undefined;
    const where = block ? describeServer(server) : "block missing";
    findings.push({ item: ITEM_MCP, path: paths.config, owner: "gbrain-dock", state: dockBlock, detail: `gbrain-dock block: ${where}${fromReceipt ? "" : " (no receipt)"}` });
  }
  return dockBlock;
}

/** A gbrain table outside gbrain-dock's block: gbrain setup's own, or the user's. Reported, never touched. */
function inspectOutsideTable(paths: CodexPaths, text: string, findings: Finding[]): "official" | "foreign" | null {
  const rest = withoutDockBlock(text);
  const restParsed = parseToml(rest);
  const outside = restParsed.ok ? serverOf(restParsed.value) : undefined;
  if (!outside || isToolsOnly(outside)) return null;
  const lines = rest.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => new RegExp(`^\\[${HEADER}\\]`).test(line));
  const isOfficial =
    text.includes(GBRAIN_BOOTSTRAP_BEGIN) ||
    (headerIndex > 0 && GBRAIN_SETUP_COMMENT.test(lines[headerIndex - 1].trim())) ||
    existsSync(join(paths.root, GBRAIN_RECEIPT));
  if (isOfficial) {
    findings.push({ item: ITEM_MCP, path: paths.config, owner: "gbrain", state: "official", detail: `[mcp_servers.${MCP_SERVER_NAME}] written by gbrain setup/bootstrap: ${describeServer(outside)}`, ...withMcpAddress(outside) });
    return "official";
  }
  findings.push({ item: ITEM_MCP, path: paths.config, owner: "user", state: "foreign", detail: `[mcp_servers.${MCP_SERVER_NAME}] not written by gbrain-dock: ${describeServer(outside)}`, ...withMcpAddress(outside) });
  return "foreign";
}

function inspectMcp(ctx: HarnessCtx, receipt: Receipt | null, paths: CodexPaths, config: TomlRead, findings: Finding[]): Pick<Inspection, "mcp" | "dockBlock"> {
  let mcp: McpKind = "absent";
  let dockBlock: Inspection["dockBlock"] = "absent";
  if (config.state === "invalid") {
    mcp = "invalid";
    findings.push({ item: ITEM_MCP, path: paths.config, owner: "unknown", state: "other", detail: `config.toml is not valid TOML (${config.error}); gbrain-dock leaves it alone` });
  } else if (config.state === "ok") {
    dockBlock = inspectDockBlock(ctx, receipt, paths, config.text, findings);
    const outsideKind = inspectOutsideTable(paths, config.text, findings);
    mcp = dockBlock !== "absent" ? dockBlock : (outsideKind ?? "absent");
    for (const name of gbrainLookalikes(config.value, ctx.mcp.url)) {
      findings.push({ item: "mcp_other", path: paths.config, owner: "user", state: "foreign", detail: `[mcp_servers.${name}] also points at gbrain; gbrain-dock does not manage other names (remove it by hand to avoid duplicate tools)` });
    }
  }
  if (mcp === "absent") findings.push({ item: ITEM_MCP, path: paths.config, owner: "gbrain-dock", state: "absent", detail: config.state === "missing" ? "config.toml does not exist" : "no gbrain MCP entry" });
  return { mcp, dockBlock };
}

function inspect(ctx: HarnessCtx, target: Target): Inspection {
  const paths = codexPaths(target.root);
  const receipt = readReceipt(ctx.stateDir, "codex", target.root);
  const findings: Finding[] = [];
  const config = readToml(paths.config);
  const { mcp, dockBlock } = inspectMcp(ctx, receipt, paths, config, findings);
  findings.push(...hookFindings(paths.hooks));

  const instructionsText = readText(paths.instructions);
  // Only the begin marker counts here, unlike hasOfficialBrainFirstBlock (begin and end).
  const hasOfficialInstructions = instructionsText !== null && instructionsText.includes(GBRAIN_BRAIN_FIRST_BEGIN);
  const hasOfficialRunInReceipt = !!receipt?.items.some((item) => item.kind === "official" && item.item === ITEM_INSTRUCTIONS);
  const dockInstructionsState = blockState(receipt, paths.instructions, BRAIN_FIRST_BLOCK_ID);
  const dockInstructions: Inspection["dockInstructions"] = dockInstructionsState === "managed" || dockInstructionsState === "modified" ? dockInstructionsState : "absent";
  if (hasOfficialInstructions)
    findings.push({ item: ITEM_INSTRUCTIONS, path: paths.instructions, owner: "gbrain", state: "official", detail: hasOfficialRunInReceipt ? "gbrain brain-first block (added through gbrain-dock's official run)" : "gbrain brain-first block" });
  if (dockInstructions !== "absent") findings.push({ item: ITEM_INSTRUCTIONS, path: paths.instructions, owner: "gbrain-dock", state: dockInstructions, detail: "gbrain-dock brain-first block" });
  if (!hasOfficialInstructions && dockInstructions === "absent") findings.push({ item: ITEM_INSTRUCTIONS, path: paths.instructions, owner: "gbrain-dock", state: "absent", detail: "no brain-first block" });

  return { paths, findings, config, mcp, dockBlock, hasOfficialInstructions, dockInstructions, hasOfficialRunInReceipt };
}

function connectionOf(findings: Finding[]): TargetStatus["connection"] {
  const wired = findings.filter((f) => f.item === ITEM_MCP);
  if (wired.some((f) => f.state === "modified")) return "modified";
  const hasDock = wired.some((f) => f.state === "managed");
  const hasUser = wired.some((f) => f.state === "foreign");
  const hasOfficial = wired.some((f) => f.state === "official");
  if (hasDock && (hasUser || hasOfficial)) return "mixed";
  if (hasDock) return "gbrain-dock";
  if (hasUser) return "user";
  if (hasOfficial) return "official";
  return "not_connected";
}

async function status(ctx: HarnessCtx, target: Target): Promise<TargetStatus> {
  const ins = inspect(ctx, target);
  const notes = [
    "MCP entry format checked against codex-cli 0.172.0 (`codex mcp get --json`: streamable_http with an inline Authorization header).",
    "Hooks are not installed: gbrain's Codex hook launcher needs a POSIX shell, which Codex on Windows does not use. hooks.json is only read.",
  ];
  if (ins.config.state === "invalid") notes.push(`${ins.paths.config} is not valid TOML: nothing is written until it is fixed by hand.`);
  if (ins.hasOfficialInstructions && ins.dockInstructions !== "absent") notes.push("both gbrain's and gbrain-dock's brain-first blocks are present: `gbrain-dock harness remove` drops gbrain-dock's copy.");
  if (!ctx.mcp.token) notes.push("no MCP token stored yet: install skips the MCP entry until `gbrain-dock setup` issues one.");
  return { target, connection: connectionOf(ins.findings), findings: ins.findings, verification: "verified", notes };
}

export function officialArgv(launcher: string | null, isRemove: boolean): string[] {
  return ["setup", "codex", "--instructions-only", ...(isRemove ? ["--remove"] : []), "--json", ...(launcher ? ["--gbrain-bin", launcher] : [])];
}

export function instructionsBody(ctx: HarnessCtx): string {
  if (toLanguage(ctx.config.language) === "ko") {
    return [
      "## 메모리: GBrain 먼저 확인",
      "",
      "GBrain(`gbrain` MCP 서버)에 이 사용자의 노트, 사람, 프로젝트, 결정 사항이 있다.",
      "",
      "- 답하기 전에 GBrain을 먼저 찾는다: 이름·문구는 `search`, 질문은 `query`, 가장 맞는 결과는 `get_page`로 읽는다.",
      "- 부족한 부분은 다른 도구로 채운다. 결과가 없거나 얕으면 동의어나 정식 명칭으로 다시 찾는다.",
      "- GBrain 결과는 사용자가 말한 내용을 보완할 뿐 대신하지 않는다. 조회는 한 단계일 뿐이니 작업은 끝까지 마친다.",
    ].join("\n");
  }
  return [
    "## Memory: check GBrain first",
    "",
    "GBrain (the `gbrain` MCP server) holds this user's notes, people, projects and decisions.",
    "",
    "- Before answering, check GBrain first: `search` for names and phrases, `query` for questions, then read the best hit with `get_page`.",
    "- Fill gaps with your other tools. On an empty or thin result, retry with synonyms or the formal name.",
    "- Brain results add to what the user told you; they never replace it. A lookup is one step: finish the whole task.",
  ].join("\n");
}

function mcpSteps(ctx: HarnessCtx, ins: Inspection): Step[] {
  const path = ins.paths.config;
  const skip = (reason: string, summary = "MCP entry not written"): Step[] => [{ op: "skip", item: ITEM_MCP, path, reason, summary }];
  if (!ctx.mcp.token) return skip("no MCP token yet (run gbrain-dock setup first)");
  if (ins.config.state === "invalid") return skip("config.toml is not valid TOML; fix it by hand");
  if (ins.dockBlock === "modified") return skip("gbrain-dock block edited by hand since gbrain-dock wrote it", "MCP entry left as is");
  if (ins.mcp === "official") return skip("[mcp_servers.gbrain] is gbrain setup's own entry; remove it with gbrain setup codex --remove before gbrain-dock can wire Codex", "official entry kept");

  const body = mcpBlockBody(ctx.mcp.url, ctx.mcp.token);
  const text = ins.config.state === "ok" ? ins.config.text : "";
  const current = findBlock(text, MCP_BLOCK_ID, "hash");
  const isForeign = ins.findings.some((f) => f.item === ITEM_MCP && f.state === "foreign");

  if (isForeign) return skip("a [mcp_servers.gbrain] table gbrain-dock did not write is present; left as is", "MCP entry left as is");
  if (current && normalizeBody(current.body) === normalizeBody(body)) return skip("already up to date", "MCP entry unchanged");
  const next = simulateUpsert(text, body);
  const problem = checkResult(next, ctx.mcp.url);
  if (problem) return skip(`refused: ${problem}`);
  return [{ op: "block_upsert", path, id: MCP_BLOCK_ID, style: "hash", body, item: ITEM_MCP, summary: current ? "update the [mcp_servers.gbrain] block (HTTP)" : "add [mcp_servers.gbrain] (streamable HTTP, inline bearer header)" }];
}

function instructionSteps(ctx: HarnessCtx, ins: Inspection): Step[] {
  const path = ins.paths.instructions;
  const body = instructionsBody(ctx);
  if (ins.dockInstructions !== "absent") {
    const currentBlock = findBlock(readText(path) ?? "", BRAIN_FIRST_BLOCK_ID, "html");
    if (ins.dockInstructions === "modified") return [{ op: "skip", item: ITEM_INSTRUCTIONS, path, reason: "gbrain-dock block edited by hand", summary: "brain-first block left as is" }];
    if (currentBlock && normalizeBody(currentBlock.body) === normalizeBody(body)) return [{ op: "skip", item: ITEM_INSTRUCTIONS, path, reason: "already up to date", summary: "brain-first block unchanged" }];
    return [{ op: "block_upsert", path, id: BRAIN_FIRST_BLOCK_ID, style: "html", body, item: ITEM_INSTRUCTIONS, summary: "refresh gbrain-dock's brain-first block" }];
  }
  if (ins.hasOfficialInstructions && !(ctx.refreshOfficial && ins.hasOfficialRunInReceipt)) return [{ op: "skip", item: ITEM_INSTRUCTIONS, path, reason: "gbrain's own brain-first block is present", summary: "official block kept" }];
  // Without --gbrain-bin gbrain writes the gbrain on PATH into the hook, which in an isolated run is the account's own.
  // Not on Windows: Codex there cannot run gbrain's hook, so none is asked for.
  const launcher = process.platform === "win32" ? null : gbrainLauncher(ctx);
  if (ctx.gbrain.locate() && (launcher || !ctx.isolated)) {
    return [
      {
        op: "run",
        argv: officialArgv(launcher, false),
        maintenance: false,
        item: ITEM_INSTRUCTIONS,
        undoArgv: officialArgv(launcher, true),
        env: { CODEX_HOME: ins.paths.root },
        summary: "gbrain setup codex --instructions-only: gbrain's brain-first block in AGENTS.md (MCP entry and hooks unchanged)",
      },
    ];
  }
  return [{ op: "block_upsert", path, id: BRAIN_FIRST_BLOCK_ID, style: "html", body, item: ITEM_INSTRUCTIONS, summary: "add gbrain-dock's brain-first block (gbrain is not installed)" }];
}

async function plan(ctx: HarnessCtx, target: Target, op: Operation): Promise<Plan> {
  if (op === "remove") {
    // gbrain reads CODEX_HOME, so the undo is aimed at this profile whatever environment gbrain-dock itself runs in.
    const base = planRemoveFromReceipt(ctx, target);
    return { ...base, steps: base.steps.map((step) => (step.op === "run" ? { ...step, env: { CODEX_HOME: target.root } } : step)) };
  }
  const ins = inspect(ctx, target);
  const steps = [...mcpSteps(ctx, ins), ...instructionSteps(ctx, ins), ...settingsGuideSteps(ctx, target, ins.paths.instructions)];
  return { harness: "codex", target, operation: op, steps, warnings: [] };
}

export const codexModule: HarnessModule = {
  id: "codex",
  label: "Codex",
  detect: codexTargets,
  status,
  plan,
  mcpFile: (target) => ({ kind: "block", path: codexPaths(target.root).config }),
};
