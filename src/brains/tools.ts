// Team brains in the AI tools: one MCP entry `gbrain-team-<id>` in every omp, pi, Claude Code and Codex profile gbrain-dock
// connected. With no local connection at all (join-only setup), offering a team store writes into the detected profiles the
// user did not turn off. The files and backups go through the same executor as the connection itself, so disconnecting a
// tool removes these entries too and a hand-edited entry is never overwritten.

import { m } from "../core/i18n.ts";
import { makeHarnessCtx } from "../commands/harness.ts";
import { findBlock, normalizeBody, upsertBlock } from "../core/blocks.ts";
import { loadConfig, type TeamBrain } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { getPointer, readJsonObject, readText, sha256 } from "../core/fsutil.ts";
import { getSecret } from "../core/secrets.ts";
import { parseToml, tomlString } from "../harness/codex.ts";
import { applyPlan } from "../harness/executor.ts";
import { choiceKey, targetsToConnect } from "../harness/choices.ts";
import { piMcpEntry } from "../harness/pi-mcp.ts";
import { isRecordedValue, listReceipts, type Receipt } from "../harness/receipts.ts";
import { bearerHeaders, bearerValue, ITEM_MCP, TEAM_ENTRY_PREFIX } from "../harness/shared.ts";
import type { HarnessCtx, HarnessId, McpFile, Plan, Step, Target } from "../harness/types.ts";

const TOOLS: readonly string[] = ["omp", "pi", "claude-code", "codex"];
const ITEM_PREFIX = "team_brain:";

export const teamEntryName = (id: string) => `${TEAM_ENTRY_PREFIX}${id}`;

export interface ToolChange {
  harness: string;
  target: string;
  path: string;
  /** Entry names that are added or updated, and removed. */
  add: string[];
  remove: string[];
  /** Why a file is left alone, when it is. */
  problem?: string;
}

interface Wanted {
  brain: TeamBrain;
  key: string;
}

/** The choice being previewed, not saved yet. */
export interface Assumed {
  id: string;
  tools: boolean;
}

async function wantedBrains(ctx: Ctx, assume?: Assumed): Promise<Wanted[]> {
  const out: Wanted[] = [];
  for (const brain of loadConfig(ctx.stateDir).teamBrains) {
    if (!brain.enabled || !(assume?.id === brain.id ? assume.tools : brain.tools)) continue;
    const key = await getSecret(ctx, `brain-${brain.id}-key`);
    if (key) out.push({ brain, key });
  }
  return out;
}

function entryValue(harness: string, { brain, key }: Wanted): unknown {
  const base = { type: "http", url: brain.url, headers: bearerHeaders(key) };
  if (harness !== "pi") return base;
  // A team brain's tools are loaded on demand: the local brain's core tools are the ones declared up front.
  const { toolExposure: _direct, ...entry } = piMcpEntry(brain.url, key);
  return { ...entry, description: `Team knowledge brain "${brain.name}" (gbrain): search and read the team's pages` };
}

function codexBody({ brain, key }: Wanted): string {
  return [`[mcp_servers.${teamEntryName(brain.id)}]`, `url = ${tomlString(brain.url)}`, `http_headers = { Authorization = ${tomlString(bearerValue(key))} }`].join("\n");
}

/** The steps that bring one profile in line, only for what differs from what gbrain-dock wrote there before. */
function profileSteps({ target, file, receipt }: Profile, wanted: Wanted[]): { steps: Step[]; change: ToolChange } {
  const path = file.path;
  const change: ToolChange = { harness: target.harness, target: target.id, path, add: [], remove: [] };
  const steps: Step[] = [];
  const written = new Map(teamItems(receipt).map((item) => [item.item.slice(ITEM_PREFIX.length), item]));

  for (const one of wanted) {
    const { id } = one.brain;
    const name = teamEntryName(id);
    const item = `${ITEM_PREFIX}${id}`;
    const record = written.get(id);
    if (file.kind === "json") {
      const value = entryValue(target.harness, one);
      if (record?.kind === "json" && isRecordedValue(record, value)) continue;
      const current = readJsonObject(path, { jsonc: file.jsonc });
      if (!record && current.state === "ok" && getPointer(current.value, ["mcpServers", name]) !== undefined) {
        change.problem = `mcpServers.${name} is already there and was not written by gbrain-dock`;
        continue;
      }
      steps.push({ op: "json_set", path, pointer: ["mcpServers", name], value, jsonc: file.jsonc, item, summary: m("harness-step.set", { entry: `mcpServers.${name}` }) });
    } else {
      const body = codexBody(one);
      if (record?.kind === "block" && record.sha256 === sha256(normalizeBody(body))) continue;
      const text = readText(path) ?? "";
      // Refused unless the file still parses with the new table in it (for example a table of the same name added by hand).
      const next = findBlock(text, `team-${id}`, "hash") || !new RegExp(`^\\[mcp_servers\\.["']?${name}["']?\\]`, "m").test(text) ? parseToml(upsertBlock(text, `team-${id}`, "hash", body)) : null;
      if (!next?.ok) {
        change.problem = next ? next.error : `[mcp_servers.${name}] is already there and was not written by gbrain-dock`;
        continue;
      }
      steps.push({ op: "block_upsert", path, id: `team-${id}`, style: "hash", body, item, summary: m("harness-step.add", { entry: `[mcp_servers.${name}]` }) });
    }
    change.add.push(name);
  }

  for (const [id, record] of written) {
    if (wanted.some((one) => one.brain.id === id)) continue;
    if (record.kind === "json") steps.push({ op: "json_remove", path: record.path, pointer: record.pointer, jsonc: record.jsonc, item: record.item, summary: m("harness-step.remove", { entry: `mcpServers.${teamEntryName(id)}` }) });
    else if (record.kind === "block") steps.push({ op: "block_remove", path: record.path, id: record.id, style: record.style, item: record.item, summary: m("harness-step.remove", { entry: `[mcp_servers.${teamEntryName(id)}]` }) });
    else continue;
    change.remove.push(teamEntryName(id));
  }
  return { steps, change };
}

interface Profile {
  target: Target;
  file: McpFile;
  receipt: Receipt | null;
}

const teamItems = (receipt: Receipt | null) => receipt?.items.filter((item) => item.item.startsWith(ITEM_PREFIX)) ?? [];

/**
 * Profiles that hold, or may get, team entries: the ones gbrain-dock connected or already wrote a team entry into. With no
 * local connection anywhere, `isOffering` adds the detected profiles the user did not turn off.
 */
function teamProfiles(hctx: HarnessCtx, isOffering: boolean): Profile[] {
  const out = new Map<string, Profile>();
  let hasLocalConnection = false;
  for (const receipt of listReceipts(hctx.stateDir)) {
    if (!TOOLS.includes(receipt.harness)) continue;
    const local = receipt.items.find((item) => item.item === ITEM_MCP);
    const entry = local ?? teamItems(receipt)[0];
    if (!entry || (entry.kind !== "json" && entry.kind !== "block")) continue;
    hasLocalConnection ||= Boolean(local);
    const target: Target = { harness: receipt.harness as HarnessId, id: receipt.target, label: receipt.target, root: receipt.root };
    out.set(choiceKey(target), { target, receipt, file: { kind: entry.kind, path: entry.path, jsonc: entry.kind === "json" ? entry.jsonc : undefined } });
  }
  if (!isOffering || hasLocalConnection) return [...out.values()];
  for (const { module, target } of targetsToConnect(hctx)) {
    const key = choiceKey(target);
    if (!TOOLS.includes(target.harness) || !module.mcpFile || out.has(key)) continue;
    out.set(key, { target, receipt: null, file: module.mcpFile(target) });
  }
  return [...out.values()];
}

async function plans(ctx: Ctx, isOffering: boolean, assume?: Assumed): Promise<{ hctx: HarnessCtx; list: { plan: Plan; change: ToolChange }[] }> {
  const hctx = await makeHarnessCtx(ctx);
  const wanted = await wantedBrains(ctx, assume);
  const list: { plan: Plan; change: ToolChange }[] = [];
  for (const profile of teamProfiles(hctx, isOffering)) {
    const { steps, change } = profileSteps(profile, wanted);
    if (!steps.length && !change.problem) continue;
    list.push({ change, plan: { harness: profile.target.harness, target: profile.target, operation: "install", steps, warnings: [] } });
  }
  return { hctx, list };
}

/** What `syncTeamTools` would change, without writing. */
export async function planTeamTools(ctx: Ctx, assume?: Assumed): Promise<ToolChange[]> {
  return (await plans(ctx, assume?.tools === true, assume)).list.map((entry) => entry.change);
}

/**
 * Writes the entries of the brains offered to the AI tools and removes the others. Each file is backed up first.
 * `isOffering` marks the user's own "give my AI tools this store" action; automatic runs never reach a new profile.
 */
export async function syncTeamTools(ctx: Ctx, { isOffering = false } = {}): Promise<ToolChange[]> {
  const { hctx, list } = await plans(ctx, isOffering);
  const done: ToolChange[] = [];
  for (const { plan, change } of list) {
    const result = await applyPlan(hctx, plan);
    const refused = result.results.filter((step) => step.outcome === "failed" || step.outcome.startsWith("skipped"));
    done.push(refused.length ? { ...change, problem: refused.map((step) => step.detail).join("; ") } : change);
  }
  return done;
}
