// 0.42.1 and older, linked ~/.gbrain: a backup pointed the brain's settings into its own check copy, so gbrain went on
// with an empty database there. At start the settings go back to the real database and what was saved meanwhile
// is kept in its own folder; nothing is merged.

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { brainConfigPath, brainDir } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, stamp, writeJsonAtomic, writeTextAtomic } from "../core/fsutil.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { flatCounts } from "./create.ts";
import { BRAIN_PART, listBrainBackups, PARTIAL_SUFFIX } from "./store.ts";

export interface StrayDatabaseReport {
  at: string;
  /** False: the real database was not found or did not open, and nothing was changed */
  isRestored: boolean;
  /** Where the settings point now */
  database: string;
  /** Folders holding what was saved while the brain was in the wrong place; pages is null when it could not be read */
  kept: { folder: string; pages: number | null }[];
}

export interface StrayDatabaseDeps {
  runner?: (ctx: Ctx) => GbrainRunner;
}

const STRAY_PATH = /^brain-[^/\\]+\.partial[/\\]verify[/\\]\.gbrain[/\\]brain\.pglite$/;
const reportPath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "stray-database.json");

export function readStrayDatabaseReport(ctx: Pick<Ctx, "stateDir">): StrayDatabaseReport | null {
  const read = readJsonObject(reportPath(ctx));
  return read.state === "ok" ? (read.value as unknown as StrayDatabaseReport) : null;
}

const isStray = (ctx: Ctx, database: string) => STRAY_PATH.test(relative(resolve(gbrainBackupRoot(ctx)), resolve(database)));
const isDatabase = (folder: string) => existsSync(join(folder, "PG_VERSION"));

/** The database the settings named before: what the newest finished backup recorded, else gbrain's own place. */
function findRealDatabase(ctx: Ctx): string | null {
  const recorded = listBrainBackups(ctx).filter((backup) => !backup.hasNoBrain).map((backup) => {
    const config = readJsonObject(join(gbrainBackupRoot(ctx), backup.name, BRAIN_PART, "config.json"));
    return config.state === "ok" && typeof config.value.database_path === "string" ? config.value.database_path : null;
  }).find((path) => path !== null && !isStray(ctx, path));
  return [recorded, join(brainDir(ctx), "brain.pglite")].find((path): path is string => !!path && isDatabase(path)) ?? null;
}

async function opens(runner: GbrainRunner): Promise<boolean> {
  try {
    return (await runner.run(["list", "--limit", "1"], { timeoutMs: 300_000 })).exitCode === 0;
  } catch {
    // A gbrain that cannot be started cannot show that the database opens
    return false;
  }
}

/** Pages in a stray database, read through settings written into its own folder; null when it cannot be read. */
async function countPages(ctx: Ctx, home: string, settings: Record<string, unknown>, runner: (ctx: Ctx) => GbrainRunner): Promise<number | null> {
  const config = join(home, ".gbrain", "config.json");
  const earlier = existsSync(config) ? readFileSync(config) : null;
  writeFileSync(config, JSON.stringify({ ...settings, database_path: join(home, ".gbrain", "brain.pglite") }), { mode: 0o600 });
  try {
    return (await flatCounts(runner({ ...ctx, gbrainHome: home }), { countsFactRows: false })).counts.pages ?? null;
  } catch {
    // Unreadable is not empty: the folder is kept
    return null;
  } finally {
    if (earlier) writeFileSync(config, earlier);
    else rmSync(config, { force: true });
  }
}

async function keepStrayPages(ctx: Ctx, settings: Record<string, unknown>, runner: (ctx: Ctx) => GbrainRunner): Promise<StrayDatabaseReport["kept"]> {
  const root = gbrainBackupRoot(ctx);
  const kept: StrayDatabaseReport["kept"] = [];
  for (const name of readdirSync(root).filter((entry) => entry.startsWith("brain-") && entry.endsWith(PARTIAL_SUFFIX))) {
    const home = join(root, name, "verify");
    const copy = join(home, ".gbrain");
    // A link here is a check that was cut off: what it leads to is the real brain
    if (!lstatSync(copy, { throwIfNoEntry: false })?.isDirectory() || !isDatabase(join(copy, "brain.pglite"))) continue;
    const pages = await countPages(ctx, home, settings, runner);
    if (pages === 0) continue;
    let folder = join(root, `split-pages-${stamp(ctx.now())}`);
    for (let number = 2; existsSync(folder); number++) folder = join(root, `split-pages-${stamp(ctx.now())}-${number}`);
    renameSync(join(root, name), folder);
    kept.push({ folder, pages });
  }
  return kept;
}

/** At start, before anything opens the brain. Returns a line for the log, or null when the settings are not affected. */
export async function repairStrayDatabase(ctx: Ctx, deps: StrayDatabaseDeps = {}): Promise<string | null> {
  const config = readJsonObject(brainConfigPath(ctx));
  if (config.state !== "ok" || typeof config.value.database_path !== "string" || !isStray(ctx, config.value.database_path)) {
    // Set right by hand since: the "nothing was changed" notice is over
    if (config.state === "ok" && readStrayDatabaseReport(ctx)?.isRestored === false) rmSync(reportPath(ctx), { force: true });
    return null;
  }
  const stray = config.value.database_path;
  const runner = deps.runner ?? ((target: Ctx) => makeGbrainRunner(target));
  const report = (isRestored: boolean, database: string, kept: StrayDatabaseReport["kept"]) => writeJsonAtomic(reportPath(ctx), { at: ctx.now().toISOString(), isRestored, database, kept } satisfies StrayDatabaseReport);
  const real = findRealDatabase(ctx);
  if (!real) {
    report(false, stray, []);
    return `the brain's settings point into a backup's check folder (${stray}) and the real database was not found; nothing was changed`;
  }
  // A check cut off before it ended leaves a link to the brain there: only the link goes
  const copy = dirname(stray);
  if (lstatSync(copy, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(copy);
  const path = realpathSync(brainConfigPath(ctx));
  const before = readFileSync(path, "utf8");
  writeJsonAtomic(path, { ...config.value, database_path: real }, { private: true });
  if (!(await opens(runner(ctx)))) {
    writeTextAtomic(path, before, { private: true });
    report(false, stray, []);
    return `the brain's settings point into a backup's check folder and ${real} did not open; nothing was changed`;
  }
  let kept: StrayDatabaseReport["kept"] = [];
  try {
    kept = await keepStrayPages(ctx, { ...config.value }, runner);
  } catch (error) {
    // The brain is back; a folder with pages is still protected from deletion where it is
    kept = [{ folder: stray, pages: null }];
    report(true, real, kept);
    return `the brain is back on ${real}; pages saved meanwhile stay at ${stray} (${errorMessage(error)})`;
  }
  report(true, real, kept);
  return `the brain is back on ${real}; kept: ${kept.map((entry) => `${entry.folder} (${entry.pages ?? "?"} pages)`).join(", ") || "nothing saved meanwhile"}`;
}

/** Before anything opens the brain. A failure leaves the start going: the settings are written in one step. */
export async function repairStrayDatabaseAtStart(ctx: Ctx, log: (line: string) => void): Promise<void> {
  try {
    const repaired = await repairStrayDatabase(ctx);
    if (repaired) log(repaired);
  } catch (error) {
    // Nothing is half done: the next start tries again
    log(`checking where the brain's database is failed: ${errorMessage(error)}`);
  }
}
