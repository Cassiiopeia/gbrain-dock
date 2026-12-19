// The uninstall plan one list serves: the command, the settings screen and the Apps & features window show the same
// delete list, keep list (each with its reason) and backup. Only manifest items are ever deleted.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { defaultDocsFolderPath } from "../core/docs-default.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { pathBytesAsync } from "../core/storage-sizes.ts";
import { hostPlatform } from "../core/platform.ts";
import type { UninstallChoices } from "../core/uninstall-dialog.ts";
import { planBackup, type BackupPlan } from "./backup.ts";
import { readInstallManifest, type ManifestFacts, type ManifestItem, type ManifestKind } from "./manifest.ts";

export interface PlanItemView {
  /** Stable name for the screen and tests: app, program-folder, autostart, bun-path, tool-connections, settings, brain, ollama, documents, your-gbrain, your-ollama. */
  id: string;
  label: string;
  /** Folder or file; null for an entry that is not a path (tool connections, registry). */
  path: string | null;
  bytes: number | null;
}

export interface PlanKeepView extends PlanItemView {
  reason: string;
}

export interface UninstallPlanView {
  deletes: PlanItemView[];
  keeps: PlanKeepView[];
  backup: BackupPlan;
  /** Folder of the brain that goes with this run; null when it stays. */
  brainDeleteDir: string | null;
}

export interface PlanDeps extends ManifestFacts {
  freeBytes?: (path: string) => number | null;
}

const byKind = (items: ManifestItem[], kind: ManifestKind) => items.find((item) => item.kind === kind);

/** The delete and keep lists for these choices, with the backup it needs. Nothing is written. */
export async function buildUninstallPlan(ctx: Ctx, choices: UninstallChoices, deps: PlanDeps = {}): Promise<UninstallPlanView> {
  const exists = deps.exists ?? existsSync;
  const items = readInstallManifest(ctx, deps);
  const deletes: PlanItemView[] = [];
  const keeps: PlanKeepView[] = [];
  const size = async (path: string | null) => (path ? await pathBytesAsync(path) : null);
  const add = async (id: string, label: string, path: string | null) => deletes.push({ id, label, path, bytes: await size(path) });
  const keep = async (id: string, label: string, path: string | null, reasonKey: string) => keeps.push({ id, label, path, bytes: await size(path), reason: m(reasonKey, { product: DISPLAY_NAME }) });

  // The program and what ties it to this PC: always removed
  const apps = items.filter((item) => item.kind === "app");
  if (apps.length) await add("app", m("uninstall.plan.app", { product: DISPLAY_NAME }), apps.map((item) => item.ref).join(", "));
  const program = byKind(items, "program-folder");
  if (program) await add("program-folder", m("uninstall.plan.programFolder"), program.ref);
  const autostart = byKind(items, "autostart");
  if (autostart) await add("autostart", m("uninstall.plan.autostart"), hostPlatform.isMac ? autostart.ref : null);
  const bunPath = byKind(items, "bun-path");
  if (bunPath) await add("bun-path", m("uninstall.plan.bunPath"), null);
  const connections = byKind(items, "tool-connections");
  if (connections) await add("tool-connections", m("uninstall.plan.toolConnections", { count: connections.ref }), null);

  // Data gbrain-dock made: deleted only when chosen
  const state = byKind(items, "state-folder");
  if (state && choices.settings) await add("settings", m("uninstall.option.settings", { product: DISPLAY_NAME }), state.ref);
  else if (state) await keep("settings", m("uninstall.option.settings", { product: DISPLAY_NAME }), state.ref, "uninstall.reason.dataChoice");
  const brainDir = join(ctx.gbrainHome, ".gbrain");
  const brain = byKind(items, "brain-folder");
  let brainDeleteDir: string | null = null;
  if (brain && choices.brain) {
    brainDeleteDir = brain.ref;
    await add("brain", m("uninstall.plan.brain"), brain.ref);
  } else if (brain) await keep("brain", m("uninstall.plan.brain"), brain.ref, "uninstall.reason.dataChoice");
  else if (exists(brainDir)) await keep("brain", m("uninstall.plan.yourBrain"), brainDir, "uninstall.reason.notCreatedByDock");
  const ollama = byKind(items, "ollama");
  if (ollama && choices.ollama) await add("ollama", m("uninstall.plan.ollama"), ollama.ref);
  else if (ollama) await keep("ollama", m("uninstall.plan.ollama"), ollama.ref, "uninstall.reason.dataChoice");
  else if (exists(hostPlatform.ollamaDir(ctx))) await keep("your-ollama", m("uninstall.plan.yourOllama"), hostPlatform.ollamaDir(ctx), "uninstall.reason.notCreatedByDock");

  // Never deleted: the user's own things
  const documents = defaultDocsFolderPath(ctx);
  if (exists(documents)) await keep("documents", m("uninstall.plan.documents"), documents, "uninstall.reason.yourFiles");
  const cli = findGbrainCli(ctx);
  // A gbrain outside gbrain-dock's program folder (bun global, a clone on PATH) is the user's
  if (cli && !hostPlatform.contains(ctx.installDir, cli)) await keep("your-gbrain", m("uninstall.plan.yourGbrain"), null, "uninstall.reason.notCreatedByDock");

  const backup = await planBackup(ctx, { settings: choices.settings && !!state, brainDir: brainDeleteDir }, { freeBytes: deps.freeBytes });
  return { deletes, keeps, backup, brainDeleteDir };
}
