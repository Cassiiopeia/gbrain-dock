// The settings screen's uninstall: the options it offers (same list as the Apps & features window) and the start of
// `gbrain-dock uninstall --apply` as a process of its own, which outlives the engine it stops.

import { join } from "node:path";
import { DockError } from "./contract.ts";
import { DISPLAY_NAME } from "./product.ts";
import type { Ctx } from "./context.ts";
import { spawnDetachedHidden } from "./hidden-process.ts";
import { isOllamaOwnedByDock } from "./ollama-install.ts";
import { storageLocations } from "./storage.ts";
import { pathBytesAsync } from "./storage-sizes.ts";
import type { SizeOf } from "./size-meter.ts";
import { UNINSTALL_OPTIONS, uninstallOptionLabel, type UninstallChoices } from "./uninstall-dialog.ts";
import { selfCommand } from "../ui/window/open.ts";
import { isLink } from "./links.ts";

/** The name the person types before anything is deleted. */
export const UNINSTALL_CONFIRM_NAME = DISPLAY_NAME;

/** How long a start that fails at once (an isolated run, a locked file) is waited for before the removal is reported as started. */
const EARLY_EXIT_WAIT_MS = 3000;

export interface UninstallOptionView {
  key: keyof UninstallChoices;
  label: string;
  paths: string[];
  /** Total size of the existing folders; null when none exists. */
  bytes: number | null;
  sizePending?: true;
  sizeFailed?: true;
}

export function isUninstallConfirmed(text: unknown): boolean {
  return typeof text === "string" && text.trim().toLowerCase() === UNINSTALL_CONFIRM_NAME.toLowerCase();
}

/** The data choices with what each deletes; Ollama is offered only when gbrain-dock installed it. */
export async function uninstallOptions(ctx: Ctx, sizeOf: SizeOf = async (path) => ({ bytes: await pathBytesAsync(path) })): Promise<UninstallOptionView[]> {
  const locations = storageLocations(ctx, { sizes: false });
  const owned = isOllamaOwnedByDock(ctx);
  const views: UninstallOptionView[] = [];
  const isBrainLinked = isLink(join(ctx.gbrainHome, ".gbrain"));
  for (const option of UNINSTALL_OPTIONS) {
    if (option.key === "ollama" && !owned) continue;
    const paths = locations.filter((row) => (option.locations as readonly string[]).includes(row.id)).map((row) => row.path);
    const readings = await Promise.all(paths.map(sizeOf));
    const isPending = readings.some((reading) => reading.isPending);
    const isFailed = !isPending && readings.some((reading) => reading.isFailed);
    const found = readings.flatMap((reading) => (reading.bytes === null ? [] : [reading.bytes]));
    const bytes = !isPending && !isFailed && found.length ? found.reduce((a, b) => a + b, 0) : null;
    views.push({ key: option.key, label: uninstallOptionLabel(option, isBrainLinked), paths, bytes, ...(isPending && { sizePending: true as const }), ...(isFailed && { sizeFailed: true as const }) });
  }
  return views;
}

/** Only the known boolean choices pass; anything else is refused. */
export function parseUninstallChoices(value: unknown): UninstallChoices {
  const input = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const known = new Set<string>(UNINSTALL_OPTIONS.map((option) => option.key));
  if (Object.keys(input).some((key) => !known.has(key))) throw new DockError("bad_request", "unknown uninstall choice");
  const choices = { settings: false, backups: false, brain: false, ollama: false };
  for (const option of UNINSTALL_OPTIONS) {
    const picked = input[option.key];
    if (picked !== undefined && typeof picked !== "boolean") throw new DockError("bad_request", `${option.key} must be true or false`);
    choices[option.key] = picked === true;
  }
  return choices;
}

/** Starts the removal detached. A start that ends within seconds with an error is reported; otherwise this engine is about to be stopped by it. */
export async function startUninstall(ctx: Ctx, choices: UninstallChoices): Promise<void> {
  const flags = UNINSTALL_OPTIONS.filter((option) => choices[option.key]).map((option) => `--${option.flag}`);
  const home = ctx.isolated ? ["--home", ctx.home] : [];
  const [command, ...args] = [...selfCommand(), "uninstall", "--apply", ...flags, ...home];
  const child = spawnDetachedHidden(command!, args, { stdio: ["ignore", "pipe", "ignore"], env: ctx.env as NodeJS.ProcessEnv });
  let output = "";
  child.stdout!.on("data", (chunk) => (output += chunk));
  const exit = await Promise.race([new Promise<number | null>((resolve) => child.once("exit", resolve)), Bun.sleep(EARLY_EXIT_WAIT_MS).then(() => undefined)]);
  if (exit === undefined) {
    child.stdout!.destroy();
    child.unref();
    return;
  }
  if (exit !== 0) {
    const reason = /"message":\s*"([^"]*)"/.exec(output)?.[1] ?? `exit ${exit}`;
    throw new DockError("uninstall_failed", reason);
  }
}
