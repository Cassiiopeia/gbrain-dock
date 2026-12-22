import { toLanguage } from "../core/i18n.ts";
// Claude Code harness, one target per profile: user-scope mcpServers.gbrain in the profile's .claude.json, and the
// brain-first block in CLAUDE.md (gbrain setup --instructions-only when gbrain is installed, else gbrain-dock's own block).
// Hooks are only reported: gbrain's as official, Orca's and the user's as other; none are touched.

import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { findBlock, normalizeBody } from "../core/blocks.ts";
import { getPointer, jsonEqual, readJsonObject, readText } from "../core/fsutil.ts";
import { redactText, redactValue } from "../core/redact.ts";
import { discoverProfiles, gbrainLauncher, officialEnv, profileOf, type ClaudeProfile } from "./claude-profile.ts";
import { blockState, jsonState, planRemoveFromReceipt } from "./executor.ts";
import { readReceipt } from "./receipts.ts";
import { replaceOwnEntryStep } from "./replaced-entry.ts";
import {
  BRAIN_FIRST_BLOCK_ID,
  ITEM_INSTRUCTIONS,
  ITEM_MCP,
  MCP_POINTER,
  MCP_SERVER_NAME,
  TEAM_ENTRY_PREFIX,
  bearerHeaders,
  hasOfficialBrainFirstBlock,
  hasSameBearer,
  withMcpAddress,
} from "./shared.ts";
import { settingsGuideSteps } from "./settings-guide.ts";
import type { Finding, HarnessCtx, HarnessModule, Operation, Plan, Step, Target, TargetStatus } from "./types.ts";

export { discoverProfiles, gbrainLauncher, officialEnv, profileFor, profileOf, toPosixPath, type ClaudeProfile } from "./claude-profile.ts";

function targetFor(profile: ClaudeProfile, taken: Set<string>): Target {
  let id = profile.envValue === null ? "default" : basename(profile.configDir);
  if (taken.has(id.toLowerCase())) id = profile.configDir;
  taken.add(id.toLowerCase());
  return {
    harness: "claude-code",
    id,
    label: profile.envValue === null ? "Claude Code (default profile)" : `Claude Code (${basename(profile.configDir)})`,
    root: profile.configDir,
    meta: { ...profile } as unknown as Record<string, unknown>,
  };
}

export function desiredEntry(ctx: HarnessCtx): Record<string, unknown> | null {
  if (!ctx.mcp.token) return null;
  return { type: "http", url: ctx.mcp.url, headers: bearerHeaders(ctx.mcp.token) };
}

const ENTRY_KEYS = ["type", "url", "command", "args", "headers", "env"];

/** Secret-free one-line shape of an MCP entry. */
export function describeEntry(entry: unknown): string {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "not an object";
  const fields = entry as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof fields.url === "string") {
    let url = fields.url;
    try {
      const parsed = new URL(fields.url);
      url = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    } catch {
      // not a parsable URL: show it with secrets masked instead
      url = redactText(fields.url);
    }
    parts.push(`${typeof fields.type === "string" ? fields.type : "http"} ${url}`);
  } else if (typeof fields.command === "string") {
    parts.push(`stdio ${basename(fields.command.replace(/\\/g, "/"))}${Array.isArray(fields.args) ? ` ${redactText(fields.args.map(String).join(" "))}` : ""}`);
  } else parts.push(`type ${String(fields.type ?? "unknown")}`);
  const headers = fields.headers && typeof fields.headers === "object" ? Object.keys(fields.headers as object) : [];
  if (headers.length) parts.push(`headers: ${headers.join(", ")}`);
  const env = fields.env && typeof fields.env === "object" ? Object.keys(fields.env as object) : [];
  if (env.length) parts.push(`env: ${env.join(", ")}`);
  const extra = Object.keys(fields).filter((key) => !ENTRY_KEYS.includes(key));
  if (extra.length) parts.push(`other keys: ${extra.join(", ")}`);
  return parts.join("; ");
}

export interface GbrainHook {
  event: string;
  /** gbrain hook subcommand: user-prompt, stop, session-start, session-end, compact, ... */
  sub: string;
  lane: string | null;
  marker: string | null;
}

export interface SettingsScan {
  state: "missing" | "invalid" | "ok";
  gbrain: GbrainHook[];
  /** Hook groups of other tools, by owner. */
  others: { orca: number; user: number };
}

/** Hook entries in settings.json, split into gbrain's own and everything else. */
export function scanSettings(path: string): SettingsScan {
  const read = readJsonObject(path);
  const out: SettingsScan = { state: read.state, gbrain: [], others: { orca: 0, user: 0 } };
  if (read.state !== "ok") return out;
  const hooks = read.value.hooks;
  if (!hooks || typeof hooks !== "object") return out;
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const list = Array.isArray((group as any)?.hooks) ? ((group as any).hooks as Record<string, unknown>[]) : [];
      let isGbrainGroup = false;
      let isOrcaGroup = false;
      for (const hook of list) {
        const text = [hook?.command, ...(Array.isArray(hook?.args) ? hook.args : [])].map((part) => String(part ?? "")).join(" ");
        const hookCommand = text.match(/gbrain[^\s'"]*['"]?\s+hook\s+([a-z][a-z-]*)/i);
        if (hookCommand || typeof hook?._gbrain === "string") {
          isGbrainGroup = true;
          out.gbrain.push({
            event,
            sub: hookCommand?.[1] ?? "?",
            lane: text.match(/GBRAIN_HOOK_LANE=([A-Za-z0-9_-]+)/)?.[1] ?? null,
            marker: typeof hook?._gbrain === "string" ? (hook._gbrain as string) : null,
          });
        } else if (/orca/i.test(text)) isOrcaGroup = true;
      }
      if (!isGbrainGroup) out.others[isOrcaGroup ? "orca" : "user"]++;
    }
  }
  return out;
}

function officialArgv(launcher: string, isRemove: boolean): string[] {
  return ["setup", "claude-code", "--instructions-only", ...(isRemove ? ["--remove"] : []), "--json", "--gbrain-bin", launcher];
}

export function blockBody(ctx: HarnessCtx): string {
  if (toLanguage(ctx.config.language) === "ko") {
    return [
      "## 메모리: GBrain 먼저 확인",
      "",
      "GBrain(`gbrain` MCP 서버)에 이 사용자의 노트, 사람, 프로젝트, 결정 사항이 있다.",
      "",
      "- 답하기 전에 GBrain을 먼저 찾는다: 이름·문구는 `search`, 질문은 `query`, 가장 맞는 결과는 `get_page`로 읽는다.",
      "- 부족한 부분은 다른 도구로 채운다. 결과가 없거나 얕으면 동의어나 정식 명칭으로 다시 찾는다.",
      "- GBrain 결과는 사용자가 말한 내용을 보탤 뿐 대신하지 않는다. 조회는 한 단계이고, 요청한 일은 끝까지 한다.",
    ].join("\n");
  }
  return [
    "## Memory: check GBrain first",
    "",
    "GBrain (the `gbrain` MCP server) holds this user's notes, people, projects and decisions.",
    "",
    "- Before answering, search GBrain first: `search` for names and phrases, `query` for questions, then read the best hit with `get_page`.",
    "- Fill gaps with your other tools. On an empty or thin result, retry with synonyms or the formal name.",
    "- Brain results add to what the user told you; they never replace it. A lookup is one step: finish the whole task.",
  ].join("\n");
}

function otherFindings(profile: ClaudeProfile, userConfig: Record<string, unknown> | null, settings: Record<string, unknown> | null): Finding[] {
  const out: Finding[] = [];
  const servers = userConfig?.mcpServers;
  if (servers && typeof servers === "object") {
    for (const [name, entry] of Object.entries(servers as Record<string, unknown>)) {
      if (name === MCP_SERVER_NAME || name.startsWith(TEAM_ENTRY_PREFIX)) continue;
      if (/gbrain/i.test(name) || /gbrain/i.test(JSON.stringify(redactValue(entry)))) {
        out.push({ item: "mcp_entry_other", path: profile.userConfig, owner: "unknown", state: "other", detail: `mcpServers.${name}: ${describeEntry(entry)} (report only)` });
      }
    }
  }
  const projects = userConfig?.projects;
  if (projects && typeof projects === "object") {
    let count = 0;
    for (const project of Object.values(projects as Record<string, unknown>)) {
      const servers = (project as any)?.mcpServers;
      if (servers && typeof servers === "object" && Object.keys(servers).some((name) => /gbrain/i.test(name))) count++;
    }
    if (count) out.push({ item: "mcp_entry_project", path: profile.userConfig, owner: "unknown", state: "other", detail: `${count} project-scope gbrain MCP entr${count === 1 ? "y" : "ies"} (report only)` });
  }
  const skillsDir = join(profile.configDir, "skills");
  try {
    for (const name of readdirSync(skillsDir)) if (/gbrain/i.test(name)) out.push({ item: "skill", path: join(skillsDir, name), owner: "unknown", state: "other", detail: "skill mentioning gbrain (report only)" });
  } catch {
    // no skills folder: nothing to report
  }
  const plugins = new Set<string>();
  const enabled = settings?.enabledPlugins;
  if (enabled && typeof enabled === "object") for (const name of Object.keys(enabled)) if (/gbrain/i.test(name)) plugins.add(name);
  const installed = readJsonObject(join(profile.configDir, "plugins", "installed_plugins.json"));
  if (installed.state === "ok") {
    const list = (installed.value.plugins ?? installed.value) as Record<string, unknown>;
    if (list && typeof list === "object") for (const name of Object.keys(list)) if (/gbrain/i.test(name)) plugins.add(name);
  }
  for (const name of plugins) out.push({ item: "plugin", path: join(profile.configDir, "plugins"), owner: "unknown", state: "other", detail: `plugin ${name} (report only)` });
  return out;
}

interface Inspection {
  profile: ClaudeProfile;
  findings: Finding[];
  mcp: { state: Finding["state"]; current: unknown; readState: "missing" | "invalid" | "ok" };
  block: { hasOfficial: boolean; officialByDock: boolean; dock: Finding["state"] | null };
  hooks: SettingsScan;
}

function inspect(ctx: HarnessCtx, target: Target): Inspection {
  const profile = profileOf(target);
  const receipt = readReceipt(ctx.stateDir, "claude-code", target.root);
  const findings: Finding[] = [];

  const userConfig = readJsonObject(profile.userConfig);
  const current = userConfig.state === "ok" ? getPointer(userConfig.value, MCP_POINTER) : undefined;
  let mcpState: Finding["state"];
  const recorded = jsonState(receipt, profile.userConfig, MCP_POINTER);
  if (recorded) mcpState = recorded;
  else mcpState = current === undefined ? "absent" : "foreign";
  const want = desiredEntry(ctx);
  let mcpDetail = userConfig.state === "invalid" ? `${profile.userConfig} is not valid JSON` : current === undefined ? "no user-scope gbrain entry" : describeEntry(current);
  if (current !== undefined && want) mcpDetail += jsonEqual(current, want) ? " (same as gbrain-dock's entry)" : hasSameBearer(current, want) ? " (gbrain-dock's token, other shape)" : " (differs from gbrain-dock's entry)";
  findings.push({ item: ITEM_MCP, path: profile.userConfig, owner: mcpState === "foreign" ? "user" : "gbrain-dock", state: mcpState, detail: mcpDetail, ...(mcpState === "foreign" ? withMcpAddress(current) : {}) });

  const mdText = readText(profile.claudeMd);
  const hasOfficial = hasOfficialBrainFirstBlock(mdText);
  const dock = blockState(receipt, profile.claudeMd, BRAIN_FIRST_BLOCK_ID) ?? (mdText && findBlock(mdText, BRAIN_FIRST_BLOCK_ID, "html") ? "modified" : null);
  const hasOfficialRun = receipt?.items.some((item) => item.kind === "official" && item.item === ITEM_INSTRUCTIONS) ?? false;
  if (hasOfficial) findings.push({ item: ITEM_INSTRUCTIONS, path: profile.claudeMd, owner: "gbrain", state: "official", detail: hasOfficialRun ? "gbrain brain-first block (added through gbrain-dock's official run)" : "gbrain brain-first block" });
  if (dock) findings.push({ item: ITEM_INSTRUCTIONS, path: profile.claudeMd, owner: "gbrain-dock", state: dock, detail: "gbrain-dock brain-first block" });
  if (!hasOfficial && !dock) findings.push({ item: ITEM_INSTRUCTIONS, path: profile.claudeMd, owner: "gbrain-dock", state: "absent", detail: "no brain-first block" });

  const hooks = scanSettings(profile.settings);
  for (const hook of hooks.gbrain) {
    findings.push({ item: "hooks", path: profile.settings, owner: "gbrain", state: "official", detail: `${hook.event}: gbrain hook ${hook.sub}${hook.lane ? ` (lane ${hook.lane})` : ""}${hook.marker ? ` [${hook.marker}]` : ""}` });
  }
  if (hooks.others.orca) findings.push({ item: "hooks_other", path: profile.settings, owner: "orca", state: "other", detail: `${hooks.others.orca} Orca hook group(s): never touched` });
  if (hooks.others.user) findings.push({ item: "hooks_other", path: profile.settings, owner: "user", state: "other", detail: `${hooks.others.user} other hook group(s): never touched` });

  const settings = readJsonObject(profile.settings);
  findings.push(...otherFindings(profile, userConfig.state === "ok" ? userConfig.value : null, settings.state === "ok" ? settings.value : null));
  return { profile, findings, mcp: { state: mcpState, current, readState: userConfig.state }, block: { hasOfficial, officialByDock: hasOfficialRun, dock }, hooks };
}

function connectionOf(findings: Finding[]): TargetStatus["connection"] {
  const wired = findings.filter((f) => f.item === ITEM_MCP || f.item === ITEM_INSTRUCTIONS || f.item === "hooks");
  if (wired.some((f) => f.state === "modified")) return "modified";
  const hasDock = wired.some((f) => f.state === "managed");
  const hasUser = wired.some((f) => f.state === "foreign");
  const hasOfficial = wired.some((f) => f.state === "official");
  if (hasDock && hasUser) return "mixed";
  if (hasDock) return "gbrain-dock";
  if (hasUser) return "user";
  if (hasOfficial) return "official";
  return "not_connected";
}

async function status(ctx: HarnessCtx, target: Target): Promise<TargetStatus> {
  const ins = inspect(ctx, target);
  const notes = [
    `${ins.profile.userConfig} is rewritten by Claude Code while it runs: gbrain-dock changes only mcpServers.gbrain, keeps the file's indentation, and a session saving at the same moment can undo the change (re-run install after closing Claude Code if status still shows it missing).`,
    "Lifecycle hooks (session-start, stop, session-end, compact) come from gbrain's bootstrap harness lane and are reported, not written, by gbrain-dock; the per-turn rule hook comes with gbrain's brain-first setup.",
  ];
  if (ins.block.hasOfficial && ins.block.dock && ins.block.dock !== "absent") notes.push("both gbrain's and gbrain-dock's brain-first blocks are present: `gbrain-dock harness remove` drops gbrain-dock's copy.");
  if (ins.hooks.state === "invalid") notes.push(`${ins.profile.settings} is not valid JSON; hooks could not be read.`);
  if (!ctx.mcp.token) notes.push("no MCP token stored yet: install skips the MCP entry until `gbrain-dock setup` issues one.");
  return { target, connection: connectionOf(ins.findings), findings: ins.findings, verification: "verified", notes };
}

async function plan(ctx: HarnessCtx, target: Target, op: Operation): Promise<Plan> {
  if (op === "remove") return planRemove(ctx, target);
  const ins = inspect(ctx, target);
  const profile = ins.profile;
  const steps: Step[] = [];

  // MCP entry
  const want = desiredEntry(ctx);
  if (!want) steps.push({ op: "skip", item: ITEM_MCP, path: profile.userConfig, reason: "no MCP token yet (run gbrain-dock setup first)", summary: "MCP entry not written" });
  else if (ins.mcp.readState === "invalid") steps.push({ op: "skip", item: ITEM_MCP, path: profile.userConfig, reason: "user config is not valid JSON; fix it by hand", summary: "MCP entry not written" });
  else if (ins.mcp.state === "modified") steps.push({ op: "skip", item: ITEM_MCP, path: profile.userConfig, reason: "entry edited by hand since gbrain-dock wrote it", summary: "MCP entry left as is" });
  else if (ins.mcp.state === "managed" && jsonEqual(ins.mcp.current, want)) steps.push({ op: "skip", item: ITEM_MCP, path: profile.userConfig, reason: "already up to date", summary: "MCP entry unchanged" });
  else if (ins.mcp.state === "foreign") {
    // Only the replace operation (the user pressed the button for this profile) takes over the user's own entry
    steps.push(op === "replace" ? replaceOwnEntryStep(profile.userConfig, want) : { op: "skip", item: ITEM_MCP, path: profile.userConfig, reason: "a gbrain entry gbrain-dock did not write is present; left as is", summary: "MCP entry left as is" });
  }
  else steps.push({ op: "json_set", path: profile.userConfig, pointer: MCP_POINTER, value: want, item: ITEM_MCP, summary: ins.mcp.state === "absent" ? "add mcpServers.gbrain (HTTP)" : "update mcpServers.gbrain" });

  // brain-first instructions
  const body = blockBody(ctx);
  if (ins.block.dock && ins.block.dock !== "absent") {
    const currentBlock = findBlock(readText(profile.claudeMd) ?? "", BRAIN_FIRST_BLOCK_ID, "html");
    if (ins.block.dock === "modified") steps.push({ op: "skip", item: ITEM_INSTRUCTIONS, path: profile.claudeMd, reason: "gbrain-dock block edited by hand", summary: "brain-first block left as is" });
    else if (currentBlock && normalizeBody(currentBlock.body) === normalizeBody(body)) steps.push({ op: "skip", item: ITEM_INSTRUCTIONS, path: profile.claudeMd, reason: "already up to date", summary: "brain-first block unchanged" });
    else steps.push({ op: "block_upsert", path: profile.claudeMd, id: BRAIN_FIRST_BLOCK_ID, style: "html", body, item: ITEM_INSTRUCTIONS, summary: "refresh gbrain-dock's brain-first block" });
  } else if (ins.block.hasOfficial && !(ctx.refreshOfficial && ins.block.officialByDock)) {
    steps.push({ op: "skip", item: ITEM_INSTRUCTIONS, path: profile.claudeMd, reason: "gbrain's own brain-first block is present", summary: "official block kept" });
  } else {
    const launcher = gbrainLauncher(ctx);
    if (launcher && ctx.gbrain.locate()) {
      steps.push({
        op: "run",
        argv: officialArgv(launcher, false),
        maintenance: false,
        env: officialEnv(ctx, profile),
        item: ITEM_INSTRUCTIONS,
        undoArgv: officialArgv(launcher, true),
        summary: "gbrain setup claude-code --instructions-only: gbrain's brain-first block and per-turn rule hook (MCP entry unchanged)",
      });
    } else {
      steps.push({ op: "block_upsert", path: profile.claudeMd, id: BRAIN_FIRST_BLOCK_ID, style: "html", body, item: ITEM_INSTRUCTIONS, summary: "add gbrain-dock's brain-first block (gbrain is not installed)" });
    }
  }
  steps.push(...settingsGuideSteps(ctx, target, profile.claudeMd));
  return { harness: "claude-code", target, operation: op, steps, warnings: [] };
}

function planRemove(ctx: HarnessCtx, target: Target): Plan {
  const profile = profileOf(target);
  const base = planRemoveFromReceipt(ctx, target);
  // The undo always runs against this profile, whatever environment gbrain-dock itself was started from.
  const steps: Step[] = base.steps.map((step) => (step.op === "run" ? { ...step, env: officialEnv(ctx, profile) } : step));
  return { ...base, steps };
}

export const claudeModule: HarnessModule = {
  id: "claude-code",
  label: "Claude Code",
  canReplaceOwnEntry: true,
  detect(ctx) {
    const taken = new Set<string>();
    return discoverProfiles(ctx).map((profile) => targetFor(profile, taken));
  },
  status,
  plan,
  mcpFile: (target) => ({ kind: "json", path: profileOf(target).userConfig }),
};
