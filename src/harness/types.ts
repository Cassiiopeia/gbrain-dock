// Harness module contract. One module per agent harness (omp, pi, claude-code, codex, antigravity, cursor).
// A module only describes: it finds targets, reports status and returns plan steps.
// Writing, backups, receipts and removal safety live in executor.ts so every harness obeys the same rules.

import type { Ctx } from "../core/context.ts";
import type { CommentStyle } from "../core/blocks.ts";
import type { GbrainRunner } from "../core/gbrain.ts";

export type HarnessId = "omp" | "pi" | "claude-code" | "codex" | "antigravity" | "cursor";

/** Who owns a piece of harness configuration. */
export type Owner = "gbrain-dock" | "gbrain" | "user" | "orca" | "unknown";

/**
 * managed: gbrain-dock's and unchanged; modified: gbrain-dock's but hand-edited (never overwritten); foreign: gbrain-related, not gbrain-dock's
 * (reported, never touched); official: owned by gbrain setup; other: unrelated to gbrain, never touched.
 */
export type ItemState = "absent" | "managed" | "modified" | "foreign" | "official" | "other";

export interface Target {
  harness: HarnessId;
  /** Stable id inside the harness, e.g. "default", ".claude-b", ".ompb". */
  id: string;
  label: string;
  /** Profile/config folder the target lives in. Receipts are keyed by it. */
  root: string;
  meta?: Record<string, unknown>;
}

/** Where an MCP entry points: an HTTP address, or a program the tool starts by itself (its own gbrain process). */
export type McpAddress =
  | { kind: "http"; host: string; port: number | null }
  | { kind: "program"; command: string };

export interface Finding {
  /** What this is: mcp_entry | recall_extension | instructions_block | hooks | rules_file | ... */
  item: string;
  path: string;
  owner: Owner;
  state: ItemState;
  detail?: string;
  /** Set on the gbrain MCP entry of a user's own setup (foreign or official): where it points. */
  address?: McpAddress;
}

/** How far the wiring format of a harness was confirmed. */
export type Verification =
  /** Format checked against the installed harness / official docs and exercised in tests. */
  | "verified"
  /** Only the MCP entry is written; hooks or extensions are not provided for this harness. */
  | "mcp_only"
  /** Format taken from docs but not exercised against a real install. */
  | "unverified";

export interface TargetStatus {
  target: Target;
  /** not_connected | gbrain-dock | official | user | mixed | modified */
  connection: "not_connected" | "gbrain-dock" | "official" | "user" | "mixed" | "modified";
  findings: Finding[];
  verification: Verification;
  notes: string[];
}

/** One planned change. Executor refuses any step that would overwrite something gbrain-dock does not own. */
export type Step =
  | { op: "file_write"; path: string; content: string; item: string; summary: string }
  | { op: "json_set"; path: string; pointer: string[]; value: unknown; jsonc?: boolean; item: string; summary: string }
  | { op: "block_upsert"; path: string; id: string; style: CommentStyle; body: string; item: string; summary: string }
  | { op: "file_remove"; path: string; item: string; summary: string }
  | { op: "json_remove"; path: string; pointer: string[]; jsonc?: boolean; item: string; summary: string }
  /** The user's own entry replaced by gbrain-dock's after the user asked for it: the file is backed up first and remove puts the entry back. */
  | { op: "json_replace"; path: string; pointer: string[]; value: unknown; jsonc?: boolean; item: string; summary: string }
  | { op: "block_remove"; path: string; id: string; style: CommentStyle; item: string; summary: string }
  /** Delegate to gbrain (official setup). maintenance: needs the gbrain server stopped first. */
  | { op: "run"; argv: string[]; maintenance: boolean; item: string; undoArgv?: string[]; env?: Record<string, string>; summary: string }
  | { op: "skip"; item: string; path?: string; reason: string; summary: string; isAlreadyInPlace?: boolean; isRefused?: boolean };

/** replace: install that also takes over a gbrain entry gbrain-dock did not write (only for a profile the user named). */
export type Operation = "install" | "remove" | "replace";

export interface Plan {
  harness: HarnessId;
  target: Target;
  operation: Operation;
  steps: Step[];
  warnings: string[];
}

export interface HarnessCtx extends Ctx {
  mcp: {
    url: string;
    /** Bearer token for the HTTP MCP server, or null before setup issued one. */
    token: string | null;
  };
  gbrain: GbrainRunner;
  /**
   * Run gbrain's official setup again where gbrain-dock ran it before (after a gbrain update, so its block and hooks match the
   * new version). A gbrain block from the user's own setup is still left alone.
   */
  refreshOfficial?: boolean;
}

/** Where a profile keeps its MCP servers: a JSON file, or a TOML file written as a marked block. */
export interface McpFile {
  kind: "json" | "block";
  path: string;
  jsonc?: boolean;
}

export interface HarnessModule {
  id: HarnessId;
  label: string;
  /** Targets present on this machine; empty when the harness is not installed. */
  detect(ctx: HarnessCtx): Target[];
  /** Set for tools that can take a team store on its own, without gbrain-dock's local entry. */
  mcpFile?(target: Target): McpFile;
  /** True when the replace operation can take over this harness' own gbrain entry (JSON mcpServers.gbrain with a backup). */
  canReplaceOwnEntry?: boolean;
  status(ctx: HarnessCtx, target: Target): Promise<TargetStatus>;
  /** Steps for one target. remove is usually planRemoveFromReceipt(); install must never touch foreign items. */
  plan(ctx: HarnessCtx, target: Target, op: Operation): Promise<Plan>;
}
