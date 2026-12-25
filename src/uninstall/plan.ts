// The uninstall plan one list serves: the command, the settings screen and the Apps & features window show the same
// delete list, keep list (each with its reason) and backup. Only manifest items are ever deleted.

import { sessionCopiesRoot } from "../maintenance/session-copies.ts";
import { existsSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { Ctx } from "../core/context.ts";
import { quoteName } from "../database/checks.ts";
import { listAsideFolders } from "../database/aside-folder.ts";
import { currentDatabaseName, damagedDatabaseFolders, isSettingsUnreadable, knownDatabases, readCurrentDatabase } from "../database/kept-copies.ts";
import { isOwnServerUrl } from "../database/private-server.ts";
import { holdsOwnBrain, privateDatabaseFolder } from "../database/private-server-uninstall.ts";
import { defaultDocsFolderPath } from "../core/docs-default.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { isGbrainInstallRunByDock } from "../core/gbrain-install-record.ts";
import { m } from "../core/i18n.ts";
import { linkTargetOf } from "../core/linked-brain.ts";
import { isLink } from "../core/links.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { ollamaModelsDir } from "../core/ollama-install.ts";
import { pathBytesAsync } from "../core/storage-sizes.ts";
import type { SizeOf } from "../core/size-meter.ts";
import { hostPlatform } from "../core/platform.ts";
import type { UninstallChoices } from "../core/uninstall-dialog.ts";
import { planBackup, type BackupPlan } from "./backup.ts";
import { isOwnTarget, isSetAsideMadeByDock, readInstallManifest, type ManifestFacts, type ManifestItem, type ManifestKind } from "./manifest.ts";

export interface PlanItemView {
  /** Stable name for the screen and tests: app, program-folder, autostart, bun-path, shell-path, tool-connections, settings, brain, ollama, documents, your-gbrain, dock-gbrain, your-ollama, set-aside, your-set-aside, database, private-database, damaged-database. */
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

const shortTime = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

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
  if (autostart) await add("autostart", m("uninstall.plan.autostart", { product: DISPLAY_NAME }), hostPlatform.isMac ? autostart.ref : null);
  const bunPath = byKind(items, "bun-path");
  if (bunPath) await add("bun-path", m("uninstall.plan.bunPath"), null);
  const shellPath = byKind(items, "shell-path");
  if (shellPath) await addLine("shell-path", m("uninstall.plan.shellPath"), shellPath.ref);
  const connections = byKind(items, "tool-connections");
  if (connections) await add("tool-connections", m("uninstall.plan.toolConnections", { count: connections.ref }), null);

  // Removed conversation text never stays behind: nothing would expire it once the program is gone
  const sessionCopies = sessionCopiesRoot(ctx);
  if (exists(sessionCopies)) await add("session-copies", m("uninstall.plan.sessionCopies"), sessionCopies);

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
  // The folder a linked brain points at is never deleted (another disk or folder): listed as kept, with where it is
  const keepLinkTarget = async (link: string) => {
    const target = linkTargetOf(link);
    await keep("brain-target", m("uninstall.plan.brainTarget"), target, exists(target) ? "uninstall.reason.linkedBrain" : "uninstall.reason.linkedBrainAway");
  };
  for (const item of dockBrains) {
    if (!choices.brain) await keep(item.id, m(item.label), item.path, "uninstall.reason.dataChoice");
    else if (isLink(item.path)) {
      // Only the link goes: no size is freed
      deletes.push({ id: item.id, label: m("uninstall.plan.brainLink"), path: item.path, bytes: null });
      await keepLinkTarget(item.path);
    } else await add(item.id, m(item.label), item.path);
  }
  // A link to a folder that is not there is left as it is, and the screen still says where the brain is
  if (isLink(brainDir) && !exists(brainDir)) await keepLinkTarget(brainDir);
  const brainDeleteDirs = choices.brain ? dockBrains.map((item) => item.path) : [];
  // Folders moving back left beside the brain. A brain inside Dock's own folder takes them with that folder.
  for (const aside of isUsedBrainInHome ? [] : listAsideFolders(brainDir)) {
    const label = m("uninstall.plan.setAside", { date: shortTime(aside.movedAt) });
    if (!isSetAsideMadeByDock(ctx, brainDir, aside.path)) await keep("your-set-aside", label, aside.path, "uninstall.reason.fromYourBrain");
    else if (!choices.brain) await keep("set-aside", label, aside.path, "uninstall.reason.dataChoice");
    else {
      await add("set-aside", label, aside.path);
      brainDeleteDirs.push(aside.path);
    }
  }
  if (!brain && !isUsedBrainInHome && exists(brainDir)) await keep("brain", m("uninstall.plan.yourBrain"), brainDir, "uninstall.reason.notCreatedByDock");
  // Databases are never dropped. With the data going, each known one comes with the line to do it by hand,
  // except for the person's own brain: that line would destroy what they made themselves
  const isOwnBrain = !brain && !isUsedBrainInHome && exists(brainDir);
  // Dock's own database is a folder here, always Dock's, holding the person's pages: it goes only with the data
  const ownDatabase = privateDatabaseFolder(ctx);
  const damaged = damagedDatabaseFolders(ctx);
  const hasOwnPages = (!!ownDatabase || damaged.length > 0) && holdsOwnBrain(ctx);
  // Settings that cannot say where the brain is keep Dock's database too: it may be the one in use
  const current = readCurrentDatabase(ctx, brainDir);
  // With no brain, no setting and no database on record there is no brain to lose
  const isBrainPlaceUnknown = !current.isKnown && (exists(brainDir) || knownDatabases(ctx, brainDir).length > 0 || isSettingsUnreadable(ctx, brainDir));
  const keptReason = isBrainPlaceUnknown ? "uninstall.reason.settingsUnreadable" : hasOwnPages ? "uninstall.reason.ownBrainInDatabase" : null;
  if (ownDatabase && choices.brain && !keptReason) await add("private-database", m("uninstall.plan.privateDatabase", { product: DISPLAY_NAME }), ownDatabase);
  else if (ownDatabase) await keep("private-database", m("uninstall.plan.privateDatabase", { product: DISPLAY_NAME }), ownDatabase, keptReason ?? "uninstall.reason.privateKeptWithPassword");
  // What a restore over that database set aside holds the same pages: it follows the same rule, copied before it goes
  for (const folder of damaged) {
    const label = m("uninstall.plan.damagedDatabase", { date: shortTime(folder.date) });
    if (choices.brain && !keptReason) {
      await add("damaged-database", label, folder.path);
      brainDeleteDirs.push(folder.path);
    } else await keep("damaged-database", label, folder.path, keptReason ?? "uninstall.reason.dataChoice");
  }
  // Deleting this folder takes away the right to write into the database the brain is in now; the backup keeps it
  const writerDatabase = brainDeleteDirs.some((dir) => !isLink(dir) && (brainDir === dir || brainDir.startsWith(dir + sep))) ? currentDatabaseName(brainDir) : null;
  for (const known of knownDatabases(ctx, brainDir)) {
    if (ownDatabase && known && isOwnServerUrl(ctx, known.url)) continue;
    // An address that cannot be read is neither printed nor turned into a DROP line: the password may be inside
    const reason = known && choices.brain && !isOwnBrain && current.isKnown
      ? m("uninstall.reason.dropYourself", { product: DISPLAY_NAME, statement: `DROP DATABASE ${quoteName(known.database)};` })
      : m("uninstall.reason.onServer", { product: DISPLAY_NAME });
    const note = known && known.name === writerDatabase ? ` ${m("uninstall.reason.writerInBackup", { dir: brainDir })}` : "";
    keeps.push({ id: "database", label: known ? m("uninstall.plan.database", { url: known.name }) : m("uninstall.plan.databaseUnreadable"), path: null, bytes: null, reason: reason + note });
  }
  const ollama = byKind(items, "ollama");
  // What goes is what the screen lists: the Ollama folder and the models folder; ~/.ollama as a whole (its keys) is never touched
  const ollamaPaths = ollama ? [ollama.ref, ollamaModelsDir(ctx)].filter((path) => isOwnTarget(ctx, path) && exists(path)).join(", ") : null;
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

  const backup = await planBackup(ctx, { settings: choices.settings && !!state, brainDirs: brainDeleteDirs, databaseDir: choices.brain && !keptReason ? ownDatabase : null }, { freeBytes: deps.freeBytes, sizeOf: deps.sizeOf });
  return { deletes, keeps, backup, brainDeleteDirs };
}
