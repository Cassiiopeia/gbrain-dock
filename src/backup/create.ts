// "Back up now" for both engines. The brain folder is copied (and the database dumped) while the server is
// stopped; the copy is opened and counted afterwards, and only a matching one gets its final name.

import { pendingRestoreHold } from "../core/pending-restore.ts";
import { withOpenedCopy } from "./open-copy.ts";
import { m } from "../core/i18n.ts";
import type { Action } from "../core/action-log.ts";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { brainDir, inspectBrain } from "../core/brain.ts";
import { gbrainEnv, type Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { outsideAddress, readBrainAddress } from "../core/database-address.ts";
import { databasePassword } from "../core/database-secret.ts";
import { copyBrainFolder, isBrainBackupPath, gbrainBackupRoot } from "../core/gbrain-backup.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { stamp } from "../core/fsutil.ts";
import { databaseBytes } from "../database/checks.ts";
import { readDatabaseUrl } from "../database/kept-copies.ts";
import { isInsideFolder, readFolderMarks } from "../database/move-back-sources.ts";
import { brainCounts } from "../database/move-back.ts";
import { measureFolder } from "../onboarding/brain-discovery.ts";
import { freeBytesAt } from "../uninstall/backup.ts";
import { countFactRows } from "./count-facts.ts";
import { dumpDatabase, dumpedCounts, parsedUrl, serverMajor, tableCounts } from "./postgres.ts";
import { ownServerToolFolders } from "../database/private-server.ts";
import { findPostgresTools, type PostgresTools } from "./postgres-tools.ts";
import { BackupRefusal } from "./refusal.ts";
import { type BackupInfo, type Backup, BACKUP_PREFIX, backupFolder, BRAIN_PART, DUMP_PART, INFO_FILE, leftOutStorage, PARTIAL_SUFFIX, removePartialBackups, removeUnlessHoldingPages, STORAGE_PART } from "./store.ts";

const SPACE_MARGIN_BYTES = 200 * 1024 * 1024;
/** Copies gbrain keeps of earlier databases: large, and not the brain in use */
const GRADUATED_PREFIX = "brain.pglite.graduated-";

export interface BackupDeps {
  runner: (ctx: Ctx) => GbrainRunner;
  /** Runs while the gbrain server is stopped; the server comes back whether or not it fails. */
  runJob: <T>(label: string, run: () => Promise<T>) => Promise<T>;
  freeBytes?: (path: string) => number | null;
  tools?: (serverMajor: number) => Promise<PostgresTools>;
  onStep?: (step: "copy" | "check") => void;
  /** gbrain-dock.log record of this job: counts and the restore steps the screen does not show */
  record?: Action;
  madeBy?: BackupInfo["madeBy"];
}

interface BrainConfig {
  database_url?: string;
  storage?: { backend?: string; localPath?: string };
}

export const readBrainConfig = (folder: string) => JSON.parse(readFileSync(join(folder, "config.json"), "utf8")) as BrainConfig;

export async function gbrainVersion(runner: GbrainRunner): Promise<string> {
  const run = await runner.run(["--version"]);
  return /(\d+(\.\d+)+)/.exec(run.stdout)?.[1] ?? "";
}

/** gbrain versions have four parts; above 0 when `a` is the newer one. */
export function compareGbrainVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  for (let i = 0; i < Math.max(left!.length, right!.length); i++) {
    const difference = (left![i] ?? 0) - (right![i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/** Totals and each source on its own, in one flat list. factsRule says how facts were counted (BackupInfo.factsRule). */
export async function flatCounts(runner: GbrainRunner, { countsFactRows = true } = {}): Promise<{ counts: Record<string, number>; factsRule?: 2 }> {
  const { pagesBySource, ...totals } = await brainCounts(runner);
  const factRows = countsFactRows ? await countFactRows(runner) : null;
  const counts = { ...totals, ...(factRows === null ? {} : { facts: factRows }), ...Object.fromEntries(Object.entries(pagesBySource).map(([id, pages]) => [`pages in ${id}`, pages])) };
  return { counts, factsRule: factRows === null ? undefined : 2 };
}

export function assertSameCounts(expected: Record<string, number>, found: Record<string, number>): void {
  const different = Object.keys(expected).filter((name) => expected[name] !== found[name]).map((name) => `${name} ${expected[name]} -> ${found[name] ?? 0}`);
  if (different.length) throw new BackupRefusal("counts", `the copy does not match (${different.join(", ")})`, { details: different.join(", ") });
}

/** Source folders of this brain that lie outside its own folder. */
async function outsideSourceFolders(runner: GbrainRunner, brain: string): Promise<string[]> {
  const run = await runner.run(["sources", "list", "--json"]);
  if (run.exitCode !== 0) throw new DockError("internal", m("rare.listSources"));
  const { sources } = run.json as { sources: { local_path: string | null }[] };
  return sources.flatMap((source) => (source.local_path && !isInsideFolder(brain, source.local_path) && existsSync(source.local_path) ? [source.local_path] : []));
}

/** Opens a throwaway copy of the copied brain and counts it: opening changes files, the backup must not. */
async function openedCounts(ctx: Ctx, deps: BackupDeps, partial: string, countsFactRows: boolean): Promise<Record<string, number>> {
  return withOpenedCopy(ctx, join(partial, BRAIN_PART), partial, async (copyCtx) => (await flatCounts(deps.runner(copyCtx), { countsFactRows })).counts);
}

/** The database gbrain itself would open for this brain: the settings' address, else the variable Dock leaves it. */
function databaseInUse(ctx: Ctx, brain: string): { url: string; password: string } {
  const env = gbrainEnv(ctx);
  const settingsUrl = readBrainAddress(brain).url;
  const outsideUrl = outsideAddress(brain, env)?.url ?? null;
  // One that cannot be read is said before anything is stopped
  const url = settingsUrl ?? outsideUrl ?? "";
  parsedUrl(url);
  const writtenIn = (address: string | null) => decodeURIComponent(readDatabaseUrl(address ?? "")?.url.password ?? "");
  const stored = databasePassword(ctx) ?? "";
  // A variable's own password belongs to its database; the stored one may be of an earlier one
  const password = settingsUrl ? stored || writtenIn(settingsUrl) || writtenIn(outsideUrl) : writtenIn(outsideUrl) || stored;
  return { url, password: password || env.PGPASSWORD || "" };
}

export async function createBackup(ctx: Ctx, deps: BackupDeps): Promise<Backup> {
  // A backup now would hold a brain that is not upgraded yet under the newer version's number
  const owed = pendingRestoreHold(ctx);
  if (owed) throw new DockError("recovery_required", owed.message);
  removePartialBackups(ctx);
  const brain = brainDir(ctx);
  // Settings that name no place at all: this brain is in the database of a variable
  const engine = inspectBrain(ctx).engine === "postgres" || readBrainAddress(brain).kind === "variableOnly" ? "postgres" : "pglite";
  const { url, password } = engine === "postgres" ? databaseInUse(ctx, brain) : { url: "", password: "" };
  const storage = readBrainConfig(brain).storage;
  const storagePath = storage?.backend === "local" && storage.localPath && !isInsideFolder(brain, storage.localPath) && existsSync(storage.localPath) ? storage.localPath : null;
  const tools = engine === "postgres" ? await (deps.tools ?? (async (major) => findPostgresTools(major, ctx.env, ownServerToolFolders(ctx, url))))(await serverMajor(url, password)) : null;

  // Asked before anything is stopped or written; a built-in brain needs the room twice, to be opened and counted
  const size = measureFolder(brain).sizeBytes + (storagePath ? measureFolder(storagePath).sizeBytes : 0) + (engine === "postgres" ? await databaseBytes(url, password) : 0);
  const needed = size * (engine === "pglite" ? 2 : 1) + SPACE_MARGIN_BYTES;
  const free = (deps.freeBytes ?? freeBytesAt)(gbrainBackupRoot(ctx));
  if (free !== null && free < needed) throw new BackupRefusal("space", "not enough free space for a backup", { needed: Math.ceil(needed / 1e6), free: Math.floor(free / 1e6) });

  let name = `${BACKUP_PREFIX}${stamp(ctx.now())}`;
  for (let number = 2; existsSync(backupFolder(ctx, name)); number++) name = `${BACKUP_PREFIX}${stamp(ctx.now())}-${number}`;
  const partial = backupFolder(ctx, `${name}${PARTIAL_SUFFIX}`);
  deps.record?.note("backup", { name });
  try {
    deps.onStep?.("copy");
    const taken = await deps.runJob("back up the brain", async () => {
      const runner = deps.runner(ctx);
      // PostgreSQL counts rows already
      const { counts, factsRule }: { counts: Record<string, number>; factsRule?: 2 } = engine === "postgres" ? { counts: await tableCounts(url, password) } : await flatCounts(runner);
      const gbrain = await gbrainVersion(runner);
      const schema = (await runner.run(["config", "get", "version"])).stdout.trim().split("\n")[0] ?? "";
      const outsideFolders = await outsideSourceFolders(runner, brain);
      const marks = readFolderMarks(outsideFolders);
      // Tokens and keys are inside: this user only
      mkdirSync(partial, { recursive: true, mode: 0o700 });
      chmodSync(partial, 0o700);
      copyBrainFolder(brain, join(partial, BRAIN_PART), (root, src) => isBrainBackupPath(root, src) && !basename(src).startsWith(GRADUATED_PREFIX));
      if (storagePath) cpSync(storagePath, join(partial, STORAGE_PART), { recursive: true });
      if (tools) await dumpDatabase(ctx, tools, url, password, join(partial, DUMP_PART));
      return { counts, factsRule, gbrain, schema, outsideFolders, marks };
    });
    deps.onStep?.("check");
    deps.record?.note("counts", taken.counts);
    assertSameCounts(taken.counts, tools ? await dumpedCounts(ctx, tools, url, join(partial, DUMP_PART)) : await openedCounts(ctx, deps, partial, !!taken.factsRule));
    const info: BackupInfo = {
      createdAt: ctx.now().toISOString(), engine, gbrainVersion: taken.gbrain, schemaVersion: taken.schema, counts: taken.counts, factsRule: taken.factsRule,
      bytes: measureFolder(partial).sizeBytes,
      excludedStorage: storage?.backend && storage.backend !== "local" ? storage.backend : null,
      storagePath,
      outsideFolders: taken.outsideFolders,
      marks: taken.marks,
      madeBy: deps.madeBy,
    };
    writeFileSync(join(partial, INFO_FILE), JSON.stringify(info, null, 2), { mode: 0o600 });
    renameSync(partial, backupFolder(ctx, name));
    return { name, ...info, hasNoBrain: false, leftOutStorage: leftOutStorage(ctx, join(backupFolder(ctx, name), BRAIN_PART), info) };
  } catch (error) {
    // Half a copy is no backup
    removeUnlessHoldingPages(ctx, partial, partial);
    throw error;
  }
}
