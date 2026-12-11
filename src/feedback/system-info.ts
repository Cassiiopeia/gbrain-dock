// The "system information" a feedback may carry: versions, the OS, the connected AI tools and a short summary of the
// recent errors. Plain lines of text; the caller masks them before anything is written.

import { arch, release, version as osVersion } from "node:os";
import type { Ctx } from "../core/context.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { queryLogs } from "../logs/merge.ts";
import { VERSION } from "../version.ts";

/** What the engine knows about the PC; every piece is read when the feedback is previewed or sent. */
export interface SystemSources {
  gbrainVersion: () => string | null;
  ollama: () => Promise<{ version: string | null; state: string } | null>;
  harnesses: () => Promise<HarnessSummary[]>;
}

/** One AI tool as the connection screen counts it: profiles found on this PC and those connected to this gbrain. */
export interface HarnessSummary {
  label: string;
  found: number;
  connected: number;
}

export interface SystemInfo {
  /** "name: value" lines. */
  lines: string[];
  /** Recent distinct errors, newest first, one line each. */
  errors: string[];
}

const ERROR_DAYS = 7;
const ERROR_LINES = 5;
const ERROR_TEXT_MAX = 200;
const DAY_MS = 86_400_000;

const OLLAMA_STATE_KEY: Record<string, string> = {
  running: "feedback-system.ollama-running",
  external: "feedback-system.ollama-external",
  starting: "feedback-system.ollama-starting",
  stopped: "feedback-system.ollama-stopped",
  failed: "feedback-system.ollama-failed",
};

function osText(): string {
  const name = process.platform === "win32" ? osVersion() : process.platform;
  return `${name} (${release()}, ${arch()})`;
}

function harnessText(items: HarnessSummary[]): string {
  const found = items.filter((item) => item.found > 0);
  if (!found.length) return m("feedback-system.no-tools");
  return found.map((item) => `${item.label} ${item.connected}/${item.found}`).join(", ");
}

/** The newest distinct error messages of the last week: text only, repeated ones counted. */
export function recentErrors(ctx: Pick<Ctx, "stateDir">, now: number): string[] {
  const page = queryLogs(ctx, { limit: 200, minLevel: "ERROR", since: now - ERROR_DAYS * DAY_MS, order: "desc", maxScan: 50_000 });
  const seen = new Map<string, { entry: (typeof page.entries)[number]; count: number }>();
  for (const entry of page.entries) {
    const key = `${entry.source}|${entry.message.split("\n")[0]}`;
    const known = seen.get(key);
    if (known) known.count++;
    else seen.set(key, { entry, count: 1 });
  }
  return [...seen.values()].slice(0, ERROR_LINES).map(({ entry, count }) => {
    const first = entry.message.split("\n")[0]!;
    const text = first.length > ERROR_TEXT_MAX ? `${first.slice(0, ERROR_TEXT_MAX)}…` : first;
    return `${entry.ts.slice(0, 19).replace("T", " ")} ${entry.source}: ${text}${count > 1 ? ` (${m("feedback-system.times", { count })})` : ""}`;
  });
}

async function settled<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    // A part that cannot be read is left out of the information; feedback never fails because of it.
    return null;
  }
}

export async function collectSystemInfo(ctx: Pick<Ctx, "stateDir">, sources: SystemSources, now: number): Promise<SystemInfo> {
  const [ollama, harnesses] = await Promise.all([settled(sources.ollama), settled(sources.harnesses)]);
  const unknown = m("feedback-system.unknown");
  const stateKey = ollama ? OLLAMA_STATE_KEY[ollama.state] : undefined;
  const lines = [
    `${DISPLAY_NAME}: ${VERSION}`,
    `gbrain: ${sources.gbrainVersion() ?? m("feedback-system.gbrain-off")}`,
    `Ollama: ${ollama ? `${ollama.version ?? m("feedback-system.no-version")}, ${stateKey ? m(stateKey) : ollama.state}` : unknown}`,
    `${m("feedback-system.os")}: ${osText()}`,
    `${m("feedback-system.tools")}: ${harnesses ? harnessText(harnesses) : unknown}`,
  ];
  return { lines, errors: (await settled(async () => recentErrors(ctx, now))) ?? [] };
}
