// gbrain-dock uninstall [--apply] [--ask] [--remove-data] [--remove-backups] [--remove-brain] [--remove-ollama]
// Take gbrain-dock off this PC. Without --apply it lists what would happen. With --apply: the AI tool connections are removed,
// sign-in start is turned off, the running gbrain-dock is stopped, the Apps & features entry is removed, and the installed files
// and the copies of removed conversations are deleted.
// The data stays unless chosen: --remove-data (gbrain-dock settings, API key, logs), --remove-brain (saved pages and memories),
// --remove-ollama (Ollama and models). --ask opens a window to choose them (what the Uninstall button of Apps & features runs).

import { makeAppLog } from "../core/app-log.ts";
import { sessionCopiesRoot } from "../maintenance/session-copies.ts";
import { runRecordedStep, startAction, type Action } from "../core/action-log.ts";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { join, win32 } from "node:path";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { autostartChoicePath, setAutostart, type RegRunner } from "../core/autostart.ts";
import { bunPathRecordPath, removeBunPath, type BunPathDeps } from "../core/bun-path.ts";
import { readShellPathRecord, removeShellPath } from "../core/shell-path.ts";
import { isSameFile } from "../core/same-file.ts";
import { isLink } from "../core/links.ts";
import { installLayout } from "../core/update.ts";
import { moveBrainsAside, putBackCopiedBrains } from "../uninstall/brain-aside.ts";
import { headlessCommand } from "../core/headless.ts";
import { removeUninstallEntry } from "../core/uninstall-entry.ts";
import { removeStartMenuShortcut } from "../core/start-menu-shortcut.ts";
import { isOllamaOwnedByDock } from "../core/ollama-install.ts";
import { hostPlatform, macBundlePaths, parseProcessList, platformFor, type Platform } from "../core/platform.ts";
import { askUninstallChoices, type UninstallChoices } from "../core/uninstall-dialog.ts";
import type { ParsedArgs } from "../cli.ts";
import { harnessCommand } from "./harness.ts";
import { serveCommand } from "./serve.ts";
import { stopPrivateServer } from "../database/private-server.ts";
import { backUpPrivateDatabase, privateDatabaseFolder } from "../database/private-server-uninstall.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { giveUpUpdateRecovery, readUpdateState, writeUpdateState } from "../core/gbrain-update.ts";
import { deleteAllSecrets, type SecretName } from "../core/secrets.ts";
import { ollamaModelsDir } from "../core/ollama-install.ts";
import { runBackup } from "../uninstall/backup.ts";
import { scanLeftovers, type LeftoverDeps } from "../uninstall/leftovers.ts";
import { isOwnTarget } from "../uninstall/manifest.ts";
import { buildUninstallPlan, type PlanDeps, type UninstallPlanView } from "../uninstall/plan.ts";

export interface UninstallDeps {
  /** reg.exe runner for the sign-in start and the Apps & features entry (tests pass a recorder: the registry is the real user's). */
  reg?: RegRunner;
  /** The user PATH registry for removing the bun folder gbrain-dock added (tests pass an in-memory store). */
  bunPath?: BunPathDeps;
  /** Overrides the host platform for the registry steps (tests). */
  platform?: string;
  /** File existence check (tests pass a fake for macOS paths). */
  exists?: (path: string) => boolean;
  /** Ends macOS processes by command-line prefix (tests pass a recorder). */
  stopProcesses?: (prefixes: string[]) => Promise<void>;
  removeHarness?: (ctx: Ctx) => Promise<void>;
  stopServe?: (ctx: Ctx) => Promise<void>;
  /** The choice window (tests pass an answer). */
  askChoices?: (showOllama: boolean, isBrainLinked: boolean) => Promise<UninstallChoices | null>;
  /** Whether the Ollama on this PC is the one gbrain-dock extracted (tests pass an answer). */
  ollamaOwned?: boolean;
  /** Deletes a data folder (tests pass a recorder); Ollama is stopped first. */
  removeDir?: (dir: string) => void;
  /** Removes the stored keys and passwords (tests pass a recorder: the Keychain is the real user's). */
  deleteSecrets?: (ctx: Ctx, keep?: readonly SecretName[]) => Promise<void>;
  /** Renames a brain folder aside (tests pass a failing one). */
  renameBrain?: typeof renameSync;
  /** Dumps Dock's own database before it goes (tests pass a recorder). */
  backUpDatabase?: (ctx: Ctx, folder: string) => Promise<void>;
  /** Deletes the installed files; the default waits for this process to exit when it runs from the installed exe. */
  deleteFiles?: (files: string[], dir: string) => void;
  /** Facts for the plan (tests pass free disk space and file existence). */
  plan?: PlanDeps;
  /** Facts for the leftover scan (tests pass the process list and file existence). */
  leftovers?: LeftoverDeps;
}

/** Runs a PowerShell script (UTF-16 encoded command: no quoting problems) with values handed over as environment variables. */
function powershellArgs(script: string): string[] {
  return ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
}

/**
 * A hidden PowerShell waits for this process to end (Windows locks a running exe), then deletes the files and the install
 * folder, retrying while something holds a file. Paths travel as environment variables, so none needs quoting.
 */
const DELETE_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  // GBRAIN_DOCK_DEL_LOG (tests only) names a file that records each step, to see why a delete did not finish.
  "function Note($text) { if ($env:GBRAIN_DOCK_DEL_LOG) { Add-Content -LiteralPath $env:GBRAIN_DOCK_DEL_LOG -Value ((Get-Date -Format o) + ' ' + $text) } }",
  "Note ('helper started, waiting for pid ' + $env:GBRAIN_DOCK_DEL_PID)",
  "Wait-Process -Id ([int]$env:GBRAIN_DOCK_DEL_PID) -Timeout 30",
  "Note 'process ended'",
  "$files = $env:GBRAIN_DOCK_DEL_FILES | ConvertFrom-Json",
  "$dir = $env:GBRAIN_DOCK_DEL_DIR",
  "for ($try = 0; $try -lt 45; $try++) {",
  "  foreach ($file in $files) { Remove-Item -LiteralPath $file -Force; if (Test-Path -LiteralPath $file) { Note ('still there: ' + $file) } }",
  "  if ($env:GBRAIN_DOCK_DEL_TREE -eq '1') { cmd.exe /c rmdir /s /q \"$dir\" 2>$null } else { Remove-Item -LiteralPath $dir -Force }",
  "  if (-not (Test-Path -LiteralPath $dir)) { break }",
  "  Start-Sleep -Seconds 1",
  "}",
].join("\n");

function deleteAfterExit(ctx: Ctx, files: string[], dir: string): void {
  const tree = win32.basename(dir).toLowerCase() === "gbrain-dock" ? "1" : "0";
  const env = { ...process.env, GBRAIN_DOCK_DEL_PID: String(process.pid), GBRAIN_DOCK_DEL_FILES: JSON.stringify(files), GBRAIN_DOCK_DEL_DIR: dir, GBRAIN_DOCK_DEL_TREE: tree };
  // Behind a windowless console host: a console program started plainly dies with this process's console.
  // Three helpers, the later ones only as a fallback: `conhost --headless` starts nothing on some Windows builds (Server 2025), and
  // both are safe to run together (the loser finds the files already gone).
  const [command, ...args] = headlessCommand(ctx, powershellArgs(DELETE_SCRIPT));
  spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true, env }).unref();
  const [direct, ...directArgs] = powershellArgs(DELETE_SCRIPT);
  spawn(direct, ["-WindowStyle", "Hidden", ...directArgs], { detached: true, stdio: "ignore", windowsHide: true, env }).unref();
  // Third helper without `detached`: a detached start is refused where the process runs inside a restricted job object (CI runners, managed PCs).
  spawn(direct, ["-WindowStyle", "Hidden", ...directArgs], { stdio: "ignore", windowsHide: true, env }).unref();
}

type ProcessStopper = (prefixes: string[]) => Promise<void>;

/** macOS: ends the processes whose command line starts with one of the prefixes (never this process). */
async function stopMacProcesses(prefixes: string[]): Promise<void> {
  const ps = Bun.spawn(["ps", "-axo", "pid=,args="], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  for (const row of parseProcessList(await new Response(ps.stdout).text())) {
    if (row.pid === process.pid || !prefixes.some((prefix) => row.args.startsWith(prefix))) continue;
    try {
      process.kill(row.pid, "SIGTERM");
    } catch {
      // Already gone: nothing left to end.
    }
  }
}

/** macOS: the app bundles and the program folder's content except the Ollama folder (it goes only when the user chose to remove Ollama); the folder itself once empty. */
function removeMacFiles(dir: string, keepName: string, bundles: string[], removeDir: (dir: string) => void): void {
  for (const name of existsSync(dir) ? readdirSync(dir) : []) if (name !== keepName) removeDir(join(dir, name));
  const failures: string[] = [];
  // One bundle that cannot go (no write right in /Applications) must not keep the other one or the folder
  for (const bundle of bundles) {
    try {
      removeDir(bundle);
    } catch (e) {
      // Kept for the caller: the rest of the removal goes on, then this is reported as a problem
      failures.push(errorMessage(e));
    }
  }
  // The folder itself goes once nothing is left in it (a kept Ollama keeps it)
  if (existsSync(dir) && readdirSync(dir).length === 0) removeDir(dir);
  if (failures.length) throw new Error(failures.join("; "));
}

/** Every other gbrain-dock of this install (the window, the tray, an update helper running from gbrain-dock.old.exe) holds a file of it: end them, not this uninstall. */
async function stopOtherInstances(ctx: Ctx, dir: string, platform: Platform, bundles: string[], stopProcesses: ProcessStopper): Promise<void> {
  if (platform.isMac) return stopProcesses(bundles.map((bundle) => `${bundle}/Contents/MacOS/`));
  if (!platform.isWindows) return;
  const script = "Get-Process -Name 'gbrain-dock*' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne [int]$env:GBRAIN_DOCK_SELF -and $_.Path -and ((Split-Path -Parent $_.Path) -ieq $env:GBRAIN_DOCK_DIR) } | Stop-Process -Force";
  const [command, ...args] = powershellArgs(script);
  const child = Bun.spawn([command, ...args], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, timeout: STOP_LIMIT_MS, env: { ...ctx.env, GBRAIN_DOCK_SELF: String(process.pid), GBRAIN_DOCK_DIR: dir } });
  await child.exited;
}

/** Ollama keeps its files locked while it runs: end the ones that run from the folders being deleted (and its tray app); an Ollama elsewhere is not touched. */
async function stopOllama(ctx: Ctx, dirs: string[], platform: Platform, stopProcesses: ProcessStopper): Promise<void> {
  if (platform.isMac) return stopProcesses(dirs.map((dir) => `${dir}/`));
  if (!platform.isWindows) return;
  const script = "$dirs = $env:GBRAIN_DOCK_DIRS -split '\\|'; Get-Process -Name 'ollama*' -ErrorAction SilentlyContinue | Where-Object { $path = $_.Path; $path -and ($dirs | Where-Object { $path.StartsWith($_ + '\\', [StringComparison]::OrdinalIgnoreCase) }) } | Stop-Process -Force";
  const [command, ...args] = powershellArgs(script);
  const child = Bun.spawn([command, ...args], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, timeout: STOP_LIMIT_MS, env: { ...ctx.env, GBRAIN_DOCK_DIRS: dirs.join("|") } });
  await child.exited;
}

/** The longest one folder may take to delete: a held file must end the step, not stall it. */
const REMOVE_LIMIT_MS = 180_000;
/** The longest a PowerShell helper that ends processes may take. */
const STOP_LIMIT_MS = 30_000;

/**
 * Deletes a folder; on Windows through cmd rmdir, which copes with the very long and deep paths the download caches have.
 * What rmdir leaves goes through rmSync in a process of its own: on a held file rmSync can run for ever.
 */
function removeFolder(dir: string): void {
  if (process.platform !== "win32") return rmSync(dir, { recursive: true, force: true });
  if (existsSync(dir)) Bun.spawnSync(["cmd.exe", "/c", "rmdir", "/s", "/q", dir], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, timeout: REMOVE_LIMIT_MS });
  if (!existsSync(dir)) return;
  const script = 'require("node:fs").rmSync(process.env.GBRAIN_DOCK_REMOVE, { recursive: true, force: true })';
  Bun.spawnSync([process.execPath, "-e", script], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, timeout: REMOVE_LIMIT_MS / 3, env: { ...process.env, BUN_BE_BUN: "1", GBRAIN_DOCK_REMOVE: dir } });
  if (existsSync(dir)) throw new DockError("files_in_use", `${dir} could not be deleted: a program holds something in it`);
}

export async function uninstallCommand(ctx: Ctx, args: ParsedArgs, deps: UninstallDeps = {}): Promise<CommandResult> {
  const platform = platformFor(deps.platform ?? hostPlatform.id);
  const layout = installLayout(ctx);
  // macOS: the app bundle in an Applications folder is what gets deleted; the exe files below are the Windows layout.
  const bundles = platform.isMac ? macBundlePaths(ctx.home).filter((bundle) => isOwnTarget(ctx, bundle) && (deps.exists ?? existsSync)(bundle)) : [];
  const files = platform.isMac ? bundles : [layout.exe, layout.old, layout.next, layout.marker].filter((file) => existsSync(file));
  let choices: UninstallChoices = { settings: args.flags["remove-data"] === true, backups: args.flags["remove-backups"] === true, brain: args.flags["remove-brain"] === true, ollama: args.flags["remove-ollama"] === true };
  // An Ollama the user installed themselves (other tools use it) is never deleted, whatever was asked.
  const ollamaDir = platform.ollamaDir(ctx);
  const ollamaOwned = deps.ollamaOwned ?? isOllamaOwnedByDock(ctx, platform, deps.exists);
  // What the screen lists is what goes: the Ollama folder and the models folder, never ~/.ollama as a whole (it holds the Ollama keys)
  const ollamaDirs = ollamaOwned ? [platform.path.resolve(ollamaDir), platform.path.resolve(ollamaModelsDir(ctx))].filter((dir) => isOwnTarget(ctx, dir)) : [];
  // The same file check serves the plan and the leftover scan (tests pass a fake for macOS paths)
  const planDeps: PlanDeps = { exists: deps.exists, ...deps.plan };
  const describe = (c: UninstallChoices, view: UninstallPlanView) => ({
    steps: [
      m("uninstall.step.harness"),
      m("uninstall.step.autostart"),
      ...(existsSync(bunPathRecordPath(ctx)) ? [m("uninstall.step.bunPath", { product: DISPLAY_NAME })] : []),
      ...(readShellPathRecord(ctx) ? [m("uninstall.step.shellPath", { file: readShellPathRecord(ctx)!.file })] : []),
      m("uninstall.step.stop", { product: DISPLAY_NAME }),
      ...(platform.isMac ? [] : [m("uninstall.step.registry")]),
      m("uninstall.step.files", { dir: platform.isMac ? [...bundles, layout.dir].join(", ") : layout.dir }),
      ...(c.settings ? [m("uninstall.step.settings", { product: DISPLAY_NAME, dir: ctx.stateDir })] : []),
      ...(c.backups ? [m("uninstall.step.backups", { dir: gbrainBackupRoot(ctx) })] : []),
      ...view.brainDeleteDirs.map((dir) => m(isLink(dir) ? "uninstall.step.brainLink" : "uninstall.step.brain", { dir })),
      ...view.deletes.filter((item) => item.id === "private-database").map((item) => m("uninstall.step.brain", { dir: item.path ?? "" })),
      ...(c.ollama ? [m("uninstall.step.ollama", { dirs: ollamaDirs.join(", ") })] : []),
    ],
    keeps: [
      c.settings ? null : m("uninstall.keep.settings", { product: DISPLAY_NAME, dir: ctx.stateDir }),
      c.backups ? null : m("uninstall.keep.backups", { dir: gbrainBackupRoot(ctx) }),
      ...view.keeps.filter((item) => item.id === "brain" || item.id === "brain-copy").map((item) => m("uninstall.keep.brain", { dir: item.path ?? "" })),
      ...view.keeps.filter((item) => item.id === "brain-target" || item.id === "set-aside" || item.id === "your-set-aside").map((item) => m("uninstall.keep.setAside", { label: item.label, dir: item.path ?? "", reason: item.reason })),
      ...view.keeps.filter((item) => item.id === "private-database").map((item) => m("uninstall.keep.setAside", { label: item.label, dir: item.path ?? "", reason: item.reason })),
      ...view.keeps.filter((item) => item.id === "database").map((item) => m("uninstall.keep.database", { database: item.label, reason: item.reason })),
      c.ollama ? null : ollamaOwned ? m("uninstall.keep.ollama") : m("uninstall.keep.ollamaOwn"),
    ].filter((line): line is string => !!line),
    files,
  });
  if (ctx.apply && args.flags.ask === true) {
    const answer = await (deps.askChoices ?? askUninstallChoices)(ollamaOwned, isLink(join(ctx.gbrainHome, ".gbrain")));
    if (!answer) return ok("uninstall", "cancelled", describe(choices, await buildUninstallPlan(ctx, choices, planDeps)), { apply: false });
    choices = answer;
  }
  choices = { ...choices, ollama: choices.ollama && ollamaOwned };
  // A cut uninstall may have left a brain under its copying name: it is planned for under its own
  const earlierAppeared = ctx.apply ? putBackCopiedBrains([ctx.gbrainHome, dockBrainHome(ctx)]).flatMap(({ dir, setAside }) => (setAside ? [{ dir, setAside }] : [])) : [];
  // One plan for the command, the settings screen and the Apps & features window (delete list, keep list with reasons, backup)
  const view = await buildUninstallPlan(ctx, choices, planDeps);
  const plan = { ...describe(choices, view), plan: view };
  if (!ctx.apply) return ok("uninstall", "plan", plan, { next: "gbrain-dock uninstall --apply" });
  if (ctx.isolated) throw new DockError("isolated_registry", "uninstall is not applied in an isolated (--home) run: the registry is shared with the real user", "run without --home");
  // Nothing is deleted when the copy of what goes does not fit; the copy is made first, while the connection records still exist
  if (view.backup.isNeeded && !view.backup.isEnoughSpace) throw new DockError("not_enough_disk_space", m("uninstall.error.diskSpace", { needed: String(view.backup.neededBytes), free: String(view.backup.freeBytes ?? 0), dir: view.backup.dir }), "free disk space or run without deleting the data");
  const problems: string[] = [];
  let record: Action | null = startAction(ctx, "uninstall", { ...choices });
  const attempt = async (label: string, run: () => Promise<unknown>): Promise<boolean> => {
    record?.step(label);
    try {
      await run();
      return true;
    } catch (e) {
      // One failed step must not leave the PC half removed: the rest still runs and the failure is reported.
      problems.push(`${label}: ${errorMessage(e)}`);
      record?.note("step-failed", { step: label, reason: errorMessage(e) });
      return false;
    }
  };
  // Dock stops first: a page saved while the copy is made would be in neither the copy nor what is left
  const isServeStopped = await attempt("serve", () => (deps.stopServe ?? (async (c) => void (await serveCommand({ ...c, apply: true }, { command: "serve", positionals: [], flags: { stop: true } } as unknown as ParsedArgs))))(ctx));
  // A brain something holds is not copied or removed, and nothing else has changed yet. The copy is made while the
  // folders have another name, so nothing can write to them meanwhile
  const copying = isServeStopped ? await moveBrainsAside(view.brainDeleteDirs, "copying", deps.renameBrain) : null;
  try {
    if (view.backup.isNeeded) await runRecordedStep(record, "backup", () => runBackup(view.backup, copying?.at));
  } finally {
    // Also logged: a backup that fails ends the command before the problems are shown
    for (const appeared of [...earlierAppeared, ...(copying?.putBack() ?? [])]) {
      makeAppLog(ctx).info("uninstall", `a folder a program made under the brain's name is kept at ${appeared.setAside} (brain: ${appeared.dir})`);
      problems.push(m("uninstall.brainAppeared", { ...appeared }));
    }
  }
  // The database is dumped, not copied: a running server's folder would not open again. Failing stops here, nothing deleted
  const databaseSource = view.backup.sources.find((source) => source.label === "database");
  if (databaseSource) await runRecordedStep(record, "database dump", () => (deps.backUpDatabase ?? backUpPrivateDatabase)(ctx, join(view.backup.dir, "database")));

  await attempt("harness", () => (deps.removeHarness ?? (async (c) => void (await harnessCommand({ ...c, apply: true }, { action: "remove" }))))(ctx));
  // The recorded "off" is dropped too: a later reinstall starts at sign-in again like a first install.
  await attempt("autostart", async () => {
    await setAutostart(ctx, false, deps.reg);
    rmSync(autostartChoicePath(ctx), { force: true });
  });
  // Only the folder gbrain-dock recorded adding goes; a bun the user put on PATH themselves stays.
  await attempt("bun-path", async () => void (await removeBunPath(ctx, { platform: deps.platform, ...deps.bunPath })));
  await attempt("shell-path", async () => void removeShellPath(ctx));
  // Left running by a Dock that was killed, it would keep the program folder open
  const isDatabaseStopped = await attempt("database", () => stopPrivateServer(ctx));
  const fromInstalledExe = isSameFile(process.execPath, layout.exe) && !deps.deleteFiles;
  // The management window, the tray and an update helper must be gone before any folder is deleted, or they keep files open.
  const stopProcesses = deps.stopProcesses ?? stopMacProcesses;
  if (!deps.deleteFiles) await attempt("windows", () => stopOtherInstances(ctx, layout.dir, platform, bundles, stopProcesses));
  await attempt("registry", async () => {
    await removeUninstallEntry(ctx, { reg: deps.reg, platform: deps.platform });
    removeStartMenuShortcut(ctx, { platform: deps.platform });
  });
  const removeDir = deps.removeDir ?? removeFolder;
  await attempt("removed conversation copies", async () => removeDir(sessionCopiesRoot(ctx)));
  if (choices.ollama) await attempt("ollama", async () => (deps.removeDir ? undefined : await stopOllama(ctx, ollamaDirs, platform, stopProcesses)));
  if (choices.ollama) for (const dir of ollamaDirs) await attempt(`ollama ${dir}`, async () => removeDir(dir));
  // Only a brain gbrain-dock created goes; the plan keeps any other, whatever was asked
  // A Dock that did not stop may still hold it open: the copy may be half a brain, so the brain stays
  let brainDeleteDirs = isServeStopped ? view.brainDeleteDirs : [];
  if (!isServeStopped) for (const dir of view.brainDeleteDirs) problems.push(`brain: kept, ${dir}: Dock could not be stopped; run the uninstall again`);
  let deleting: string[] = [];
  // A missing brain beside the last update's result reads as one that update lost: a later setup would stop and offer older
  // pages. The result goes first, so a power cut at any moment of the removal leaves none
  const lastUpdate = brainDeleteDirs.length ? readUpdateState(ctx).lastResult : null;
  if (lastUpdate) await attempt("update record", async () => writeUpdateState(ctx, { lastResult: null }));
  const isBrainFree = await attempt("brain", async () => void (deleting = (await moveBrainsAside(brainDeleteDirs, "deleting", deps.renameBrain)).moved));
  // Held since the copy: every brain folder stays as it is
  if (!isBrainFree) brainDeleteDirs = [];
  if (!isBrainFree && lastUpdate) await attempt("update record", async () => writeUpdateState(ctx, { lastResult: lastUpdate }));
  if (deleting.length) await attempt("update record", async () => giveUpUpdateRecovery(ctx));
  for (const dir of deleting) await attempt(`brain ${dir}`, async () => removeDir(dir));
  // Settings go without the backups folder unless it was chosen too, and without the brain folder kept inside the state folder
  // unless the plan lists it for deletion (both can hold the only copy)
  // Dock's own database goes only with the data, after its server has stopped
  // Something that may still be writing keeps the folder: the copy may lack what was saved last
  const isDatabaseSafe = isServeStopped && isDatabaseStopped;
  if (databaseSource && isDatabaseSafe) await attempt("database folder", async () => removeDir(databaseSource.from));
  else if (databaseSource) problems.push(`database folder: kept, ${databaseSource.from}: Dock or its database could not be stopped; run the uninstall again`);
  const isDatabaseKept = databaseSource ? !isDatabaseSafe : privateDatabaseFolder(ctx) !== null;
  const backupsDir = gbrainBackupRoot(ctx);
  if (choices.settings) {
    // The log goes with the settings: its record ends here
    record?.done({ problems: problems.length });
    record = null;
    // Before the folder goes: its files are the list of what to remove from the Keychain
    // A kept database keeps the password that opens it
    await attempt("stored keys", () => (deps.deleteSecrets ?? deleteAllSecrets)(ctx, isDatabaseKept ? ["private-server-password"] : []));
    await attempt("settings", async () => {
      const brainHome = dockBrainHome(ctx);
      const kept = [...(choices.backups ? [] : [backupsDir]), ...(brainDeleteDirs.includes(brainHome) ? [] : [brainHome]), ...(isDatabaseKept ? [join(ctx.stateDir, "secrets")] : [])].filter((dir) => existsSync(dir));
      if (!kept.length) return removeDir(ctx.stateDir);
      for (const name of readdirSync(ctx.stateDir)) if (!kept.includes(join(ctx.stateDir, name))) removeDir(join(ctx.stateDir, name));
    });
  } else if (choices.backups) await attempt("backups", async () => removeDir(backupsDir));
  await attempt("files", async () => {
    if (deps.deleteFiles) return deps.deleteFiles(files, layout.dir);
    if (platform.isMac) return removeMacFiles(layout.dir, platform.path.basename(ollamaDir), bundles, removeDir);
    // Everything but the exe this process runs from goes now, from here: cmd and PowerShell may not list a folder's content on some PCs.
    const self = fromInstalledExe ? win32.basename(process.execPath).toLowerCase() : null;
    for (const name of existsSync(layout.dir) ? readdirSync(layout.dir) : []) {
      if (name.toLowerCase() === self) continue;
      try {
        removeFolder(join(layout.dir, name));
      } catch {
        // Held by a stray process: the helper below tries again.
      }
    }
    if (fromInstalledExe) return deleteAfterExit(ctx, files, layout.dir);
    // Run from another copy (Downloads, a checkout): nothing is locked by this process, so the folder goes now.
    try {
      removeFolder(layout.dir);
    } catch {
      // The folder is held by a process: the helper retries after this one exits.
      deleteAfterExit(ctx, files, layout.dir);
    }
  });
  // Is anything of gbrain-dock still on the PC (the running exe on Windows is removed by the helper after exit)
  const leftoverReport = await scanLeftovers(ctx, view, { exists: deps.exists, pendingPaths: fromInstalledExe && !platform.isMac ? [layout.dir] : [], ...deps.leftovers });
  for (const leftover of leftoverReport.leftovers) problems.push(`leftover ${leftover.kind}: ${leftover.ref}`);
  if (problems.length) record?.fail(problems.join("; "));
  else record?.done();
  const backup = view.backup.isNeeded ? { dir: view.backup.dir, bytes: view.backup.bytes } : null;
  return ok("uninstall", problems.length ? "partial" : "removed", { ...plan, problems, leftovers: leftoverReport, backup }, { apply: true, next: problems.length ? "see problems; run gbrain-dock uninstall --apply again" : null });
}
