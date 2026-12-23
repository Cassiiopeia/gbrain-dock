// The uninstall plan one list serves: the command, the settings screen and the Apps & features window show the same
// delete list, keep list (each with its reason) and backup. Only manifest items are ever deleted.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import type { Ctx } from "../core/context.ts";
import { defaultDocsFolderPath } from "../core/docs-default.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { isGbrainInstallRunByDock } from "../core/gbrain-install-record.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { ollamaModelsDir } from "../core/ollama-install.ts";
import { pathBytesAsync } from "../core/storage-sizes.ts";
import type { SizeOf } from "../core/size-meter.ts";
import { hostPlatform } from "../core/platform.ts";
import type { UninstallChoices } from "../core/uninstall-dialog.ts";
import { planBackup, type BackupPlan } from "./backup.ts";
import { readInstallManifest, type ManifestFacts, type ManifestItem, type ManifestKind } from "./manifest.ts";

export interface PlanItemView {
  /** Stable name for the screen and tests: app, program-folder, autostart, bun-path, shell-path, tool-connections, settings, brain, ollama, documents, your-gbrain, dock-gbrain, your-ollama, database. */
  id: string;
  label: string;
  /** Folder or file; null for an entry that is not a path (tool connections, registry). */
  path: string | null;
  bytes: number | null;
  sizePending?: true;
  sizeFailed?: true;
}

export interface PlanKeepView extends PlanItemView {
  reason: string;
}

export interface UninstallPlanView {
  deletes: PlanItemView[];
  keeps: PlanKeepView[];
  backup: BackupPlan;
  /** Brain folders that go with this run, each listed under deletes; empty when brains stay. */
  brainDeleteDirs: string[];
}

export interface PlanDeps extends ManifestFacts {
  freeBytes?: (path: string) => number | null;
  /** The settings screen passes its background meter; the command measures and waits. */
  sizeOf?: SizeOf;
}

const byKind = (items: ManifestItem[], kind: ManifestKind) => items.find((item) => item.kind === kind);

/** Where the brain lives when it is on PostgreSQL, without any password; null for a built-in brain. */
function postgresAddress(brainDir: string): string | null {
  try {
    const config = JSON.parse(readFileSync(join(brainDir, "config.json"), "utf8")) as { engine?: string; database_url?: string };
    if (config.engine !== "postgres" || !config.database_url) return null;
    const url = new URL(config.database_url);
    return `${url.hostname}:${url.port || "5432"}${url.pathname}`;
  } catch {
    return null; // no brain, or a settings file that cannot be read: nothing to name
  }
}

/** The delete and keep lists for these choices, with the backup it needs. Nothing is written. */
export async function buildUninstallPlan(ctx: Ctx, choices: UninstallChoices, deps: PlanDeps = {}): Promise<UninstallPlanView> {
  const exists = deps.exists ?? existsSync;
  const items = readInstallManifest(ctx, deps);
  const deletes: PlanItemView[] = [];
  const keeps: PlanKeepView[] = [];
  const sizeOf: SizeOf = deps.sizeOf ?? (async (path) => ({ bytes: await pathBytesAsync(path) }));
  const size = async (path: string | null) => {
    const reading = path ? await sizeOf(path) : { bytes: null };
    return { bytes: reading.bytes, ...(reading.isPending && { sizePending: true as const }), ...(reading.isFailed && { sizeFailed: true as const }) };
  };
  const add = async (id: string, label: string, path: string | null) => deletes.push({ id, label, path, ...(await size(path)) });
  // A line inside the user's own file: the path is named, the file's size is not freed
  const addLine = async (id: string, label: string, path: string) => deletes.push({ id, label, path, bytes: null });
  const keep = async (id: string, label: string, path: string | null, reasonKey: string) => keeps.push({ id, label, path, ...(await size(path)), reason: m(reasonKey, { product: DISPLAY_NAME }) });

  // The program and what ties it to this PC: always removed
  const apps = items.filter((item) => item.kind === "app");
  if (apps.length) await add("app", m("uninstall.plan.app", { product: DISPLAY_NAME }), apps.map((item) => item.ref).join(", "));
  const program = byKind(items, "program-folder");
  if (program) await add("program-folder", m("uninstall.plan.programFolder"), program.ref);
  const autostart = byKind(items, "autostart");
  if (autostart) await add("autostart", m("uninstall.plan.autostart"), hostPlatform.isMac ? autostart.ref : null);
  const bunPath = byKind(items, "bun-path");
  if (bunPath) await add("bun-path", m("uninstall.plan.bunPath"), null);
  const shellPath = byKind(items, "shell-path");
  if (shellPath) await addLine("shell-path", m("uninstall.plan.shellPath"), shellPath.ref);
  const connections = byKind(items, "tool-connections");
  if (connections) await add("tool-connections", m("uninstall.plan.toolConnections", { count: connections.ref }), null);

  // Data gbrain-dock made: deleted only when chosen
  const state = byKind(items, "state-folder");
  if (state && choices.settings) await add("settings", m("uninstall.option.settings", { product: DISPLAY_NAME }), state.ref);
  else if (state) await keep("settings", m("uninstall.option.settings", { product: DISPLAY_NAME }), state.ref, "uninstall.reason.dataChoice");
  // The backups folder inside the state folder is its own choice: the only copy of the brain before updates and of the AI tools' original files
  const backupsDir = gbrainBackupRoot(ctx);
  if (state && exists(backupsDir)) {
    if (choices.backups) await add("backups", m("uninstall.option.backups"), backupsDir);
    else await keep("backups", m("uninstall.option.backups"), backupsDir, "uninstall.reason.yourBackups");
  }
  const brainDir = join(ctx.gbrainHome, ".gbrain");
  const brain = byKind(items, "brain-folder");
  // The folder gbrain-dock keeps its own brains in (a copy, a separate one, set-aside ones): one item, also while another brain is in use
  const brainHome = dockBrainHome(ctx);
  const hasBrainHome = existsSync(brainHome) && readdirSync(brainHome).length > 0;
  // A brain inside that folder is gbrain-dock's whatever the records say
  const isUsedBrainInHome = brainDir.startsWith(brainHome + sep) && existsSync(brainDir);
  const dockBrains: { id: string; label: string; path: string }[] = [];
  if (brain && !isUsedBrainInHome) dockBrains.push({ id: "brain", label: "uninstall.plan.brain", path: brain.ref });
  if (hasBrainHome) dockBrains.push(isUsedBrainInHome ? { id: "brain", label: "uninstall.plan.brain", path: brainHome } : { id: "brain-copy", label: "uninstall.plan.brainCopy", path: brainHome });
  for (const item of dockBrains) {
    if (choices.brain) await add(item.id, m(item.label), item.path);
    else await keep(item.id, m(item.label), item.path, "uninstall.reason.dataChoice");
  }
  const brainDeleteDirs = choices.brain ? dockBrains.map((item) => item.path) : [];
  if (!brain && !isUsedBrainInHome && exists(brainDir)) await keep("brain", m("uninstall.plan.yourBrain"), brainDir, "uninstall.reason.notCreatedByDock");
  // Pages on a PostgreSQL server are never touched, whatever is chosen
  const server = postgresAddress(brainDir);
  if (server) keeps.push({ id: "database", label: m("uninstall.plan.database", { url: server }), path: null, bytes: null, reason: m("uninstall.reason.onServer", { product: DISPLAY_NAME }) });
  const ollama = byKind(items, "ollama");
  // What goes is what the screen lists: the Ollama folder and the models folder; ~/.ollama as a whole (its keys) is never touched
  const ollamaPaths = ollama ? [ollama.ref, ollamaModelsDir(ctx)].filter((path) => exists(path)).join(", ") : null;
  if (ollama && choices.ollama) await add("ollama", m("uninstall.plan.ollama"), ollamaPaths);
  else if (ollama) await keep("ollama", m("uninstall.plan.ollama"), ollamaPaths, "uninstall.reason.dataChoice");
  else if (exists(hostPlatform.ollamaDir(ctx))) await keep("your-ollama", m("uninstall.plan.yourOllama"), hostPlatform.ollamaDir(ctx), "uninstall.reason.notCreatedByDock");

  // Never deleted: the user's own things
  const documents = defaultDocsFolderPath(ctx);
  if (exists(documents)) await keep("documents", m("uninstall.plan.documents"), documents, "uninstall.reason.yourFiles");
  const cli = findGbrainCli(ctx);
  // A gbrain outside gbrain-dock's program folder is the user's (a clone on PATH, their own bun global), except the copy gbrain-dock installed into bun's shared folder: that one stays too, named as gbrain-dock's
  if (cli && !hostPlatform.contains(ctx.installDir, cli)) {
    if (isGbrainInstallRunByDock(ctx)) await keep("dock-gbrain", m("uninstall.plan.dockGbrain", { product: DISPLAY_NAME }), null, "uninstall.reason.sharedBunFolder");
    else await keep("your-gbrain", m("uninstall.plan.yourGbrain"), null, "uninstall.reason.notCreatedByDock");
  }

  const backup = await planBackup(ctx, { settings: choices.settings && !!state, brainDirs: brainDeleteDirs }, { freeBytes: deps.freeBytes, sizeOf: deps.sizeOf });
  return { deletes, keeps, backup, brainDeleteDirs };
}
