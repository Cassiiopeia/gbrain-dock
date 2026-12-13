// Names, markers and small helpers shared by the harness modules.

import { statSync } from "node:fs";
import { resolve } from "node:path";
import { isTokenMatch } from "../core/token.ts";

/** Name of the gbrain MCP server entry in every harness config. */
export const MCP_SERVER_NAME = "gbrain";
/** JSON pointer of the gbrain entry in mcpServers-style configs (Claude Code, Cursor, omp). */
export const MCP_POINTER = ["mcpServers", MCP_SERVER_NAME];

/** Entries of team brains offered to the AI tools: `gbrain-team-<id>` (brains/tools.ts). */
export const TEAM_ENTRY_PREFIX = "gbrain-team-";

/** Finding/receipt item names. */
export const ITEM_MCP = "mcp_entry";
export const ITEM_INSTRUCTIONS = "instructions_block";
/** Skip reason of a managed item identical to what gbrain-dock would write: nothing to do, so the profile counts as connected. */
export const UP_TO_DATE = "already in place";

/** Id of gbrain-dock's brain-first marker block in CLAUDE.md / AGENTS.md. */
export const BRAIN_FIRST_BLOCK_ID = "brain-first";
/** Markers of the brain-first block gbrain setup writes itself. */
export const GBRAIN_BRAIN_FIRST_BEGIN = "<!-- gbrain:brain-first:begin -->";
export const GBRAIN_BRAIN_FIRST_END = "<!-- gbrain:brain-first:end -->";

export function bearerValue(token: string): string {
  return `Bearer ${token}`;
}

export function bearerHeaders(token: string): { Authorization: string } {
  return { Authorization: bearerValue(token) };
}

/** The Authorization header value of an MCP entry, or null when it has none. */
export function authorizationOf(entry: unknown): string | null {
  const headers = (entry as { headers?: unknown } | null)?.headers;
  if (!headers || typeof headers !== "object") return null;
  const authorization = (headers as Record<string, unknown>).Authorization;
  return typeof authorization === "string" ? authorization : null;
}

/** Whether the existing entry carries the same Authorization value as the managed one (compared, never printed). */
export function hasSameBearer(existing: unknown, managed: unknown): boolean {
  const expected = authorizationOf(managed);
  return expected !== null && isTokenMatch(authorizationOf(existing), expected);
}

/** Whether text holds gbrain's own brain-first block (begin marker followed by its end marker). */
export function hasOfficialBrainFirstBlock(text: string | null): boolean {
  if (!text) return false;
  const start = text.indexOf(GBRAIN_BRAIN_FIRST_BEGIN);
  return start >= 0 && text.indexOf(GBRAIN_BRAIN_FIRST_END, start) > start;
}

/** Case-insensitive path equality after resolving and dropping trailing separators. */
export function isSamePath(left: string, right: string): boolean {
  const normalize = (path: string) => resolve(path).replace(/[\\/]+$/, "").toLowerCase();
  return normalize(left) === normalize(right);
}

export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
