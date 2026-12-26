// 0.42.1 and older, linked ~/.gbrain: a backup pointed the brain's settings into its own check copy, so gbrain went on
// with an empty database there. At start the settings go back to the real database and what was saved meanwhile is
// kept in its own folder; nothing is merged.
// Order, so that a cut at any point loses nothing: the real database opens > each stray folder is written into the
// report > the settings are switched > the folders move out of the partial backups > the pages are counted.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { brainConfigPath, brainDir } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, stamp, writeJsonAtomic } from "../core/fsutil.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { flatCounts } from "./create.ts";
import { BRAIN_PART, isCheckCopyDatabase, isStrayCheckCopy, listBrainBackups, PARTIAL_SUFFIX, strayReportPath as reportPath } from "./store.ts";
import { removeKeepingLinkTargets } from "../core/links.ts";
import { pointsInto } from "../core/same-file.ts";

export interface KeptStray {
  /** The partial backup the database was in, and the folder it moves to */
  from: string;
  folder: string;
  /** null: not counted yet, or it could not be read */
  pages: number | null;
  isCounted: boolean;
}

export interface StrayDatabaseReport {
  at: string;
  /** False: nothing was changed, because the real database was not certain or did not open */
  isRestored: boolean;
  /** Where the settings point now */
  database: string;
  /** Places that may hold the real database, when none was certain */
  candidates: string[];
  /** Folders holding what was saved while the brain was in the wrong place */
  kept: KeptStray[];
}

export interface StrayDatabaseDeps {
  runner?: (ctx: Ctx) => GbrainRunner;
  /** Called between the steps (tests cut the repair there) */
  step?: (name: "opened" | "recorded" | "moved" | "switched" | "counting") => void;
}

type Settings = Record<string, unknown>;

export function readStrayDatabaseReport(ctx: Pick<Ctx, "stateDir">): StrayDatabaseReport | null {
  const read = readJsonObject(reportPath(ctx));
  return read.state === "ok" ? (read.value as unknown as StrayDatabaseReport) : null;
}

const saveReport = (ctx: Ctx, report: StrayDatabaseReport) => writeJsonAtomic(reportPath(ctx), report);
const isDatabase = (folder: string) => existsSync(join(folder, "PG_VERSION"));

/** The real database is the one in the brain folder; a backup that names another existing place makes it uncertain. */
function findRealDatabase(ctx: Ctx): { real: string | null; candidates: string[] } {
  const inBrainFolder = join(brainDir(ctx), "brain.pglite");
  const recorded = listBrainBackups(ctx).filter((backup) => !backup.hasNoBrain).flatMap((backup) => {
    const config = readJsonObject(join(gbrainBackupRoot(ctx), backup.name, BRAIN_PART, "config.json"));
    const path = config.state === "ok" ? config.value.database_path : null;
    return typeof path === "string" && !isCheckCopyDatabase(ctx, path) && isDatabase(path) ? [path] : [];
  });
  const isThere = isDatabase(inBrainFolder);
  const others = [...new Set(recorded.map((path) => realpathSync(path)))].filter((path) => !isThere || path !== realpathSync(inBrainFolder));
  return { real: isThere && !others.length ? inBrainFolder : null, candidates: [...(isThere ? [inBrainFolder] : []), ...others] };
}

/** Opens the database from a throwaway home, so nothing of the brain in use changes when it cannot be opened. */
async function opens(ctx: Ctx, settings: Settings, database: string, runner: (ctx: Ctx) => GbrainRunner): Promise<boolean> {
  mkdirSync(join(ctx.stateDir, "run"), { recursive: true });
  const home = mkdtempSync(join(ctx.stateDir, "run", "open-check-"));
  try {
    mkdirSync(join(home, ".gbrain"));
    writeFileSync(join(home, ".gbrain", "config.json"), JSON.stringify({ ...settings, database_path: database }), { mode: 0o600 });
    return (await runner({ ...ctx, gbrainHome: home }).run(["list", "--limit", "1"], { timeoutMs: 300_000 })).exitCode === 0;
  } catch {
    // A gbrain that cannot be started cannot show that the database opens
    return false;
  } finally {
    removeKeepingLinkTargets(home);
  }
}

/** Writes down which partial backups hold a stray database: from then on no cleanup removes them. */
function recordStrayFolders(ctx: Ctx, report: StrayDatabaseReport, pointed: string | null, step: NonNullable<StrayDatabaseDeps["step"]>): void {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return;
  for (const name of readdirSync(root).filter((entry) => entry.startsWith("brain-") && entry.endsWith(PARTIAL_SUFFIX))) {
    const from = join(root, name);
    if (!isStrayCheckCopy(from, pointed ?? "", brainDir(ctx)) || !isDatabase(join(from, "verify", ".gbrain", "brain.pglite"))) continue;
    if (report.kept.some((entry) => entry.from === from && !existsSync(entry.folder))) continue;
    let folder = join(root, `split-pages-${stamp(ctx.now())}`);
    for (let number = 2; existsSync(folder) || report.kept.some((entry) => entry.folder === folder); number++) folder = join(root, `split-pages-${stamp(ctx.now())}-${number}`);
    report.kept.push({ from, folder, pages: null, isCounted: false });
  }
  if (!report.kept.length) return;
  // Written first: a cut before the rename is finished by the next start
  saveReport(ctx, report);
  step("recorded");
}

/** The written-down folders leave the partial backups. One the settings reach into, or may reach into, stays. */
function moveStrayFolders(ctx: Ctx, report: StrayDatabaseReport, pointed: string | null, log: string[], step: NonNullable<StrayDatabaseDeps["step"]>): void {
  if (!report.kept.length) return;
  const stays = new Set<KeptStray>();
  for (const entry of report.kept) {
    const { from, folder } = entry;
    if (existsSync(folder) || !existsSync(from)) continue;
    const isInUse = pointsInto(from, pointed ?? "");
    if (isInUse === false) renameSync(from, folder);
    else {
      stays.add(entry);
      log.push(isInUse ? `${from} holds the database in use; it was not moved` : `cannot tell whether ${pointed} is in ${from}; it was not moved`);
    }
  }
  if (stays.size) {
    // Not kept anywhere else: the report would send the person to a folder that is not there
    report.kept = report.kept.filter((entry) => !stays.has(entry));
    saveReport(ctx, report);
  }
  step("moved");
}

/** Pages of a kept database, read through settings written beside it; null when it cannot be read. */
async function countPages(ctx: Ctx, folder: string, settings: Settings, runner: (ctx: Ctx) => GbrainRunner): Promise<number | null> {
  const home = join(folder, "verify");
  // The kept database is the built-in one, whatever the brain in use has moved to since
  const { database_url: _url, ...own } = settings;
  writeFileSync(join(home, ".gbrain", "config.json"), JSON.stringify({ ...own, engine: "pglite", database_path: join(home, ".gbrain", "brain.pglite") }), { mode: 0o600 });
  try {
    return (await flatCounts(runner({ ...ctx, gbrainHome: home }), { countsFactRows: false })).counts.pages ?? null;
  } catch {
    // Unreadable is not empty: the folder stays either way
    return null;
  }
}

async function countKeptPages(ctx: Ctx, report: StrayDatabaseReport, settings: Settings, runner: (ctx: Ctx) => GbrainRunner, step: NonNullable<StrayDatabaseDeps["step"]>): Promise<void> {
  for (const entry of report.kept.filter((kept) => !kept.isCounted && existsSync(join(kept.folder, "verify", ".gbrain")))) {
    step("counting");
    entry.pages = await countPages(ctx, entry.folder, settings, runner);
    entry.isCounted = true;
    saveReport(ctx, report);
  }
}

/**
 * At start, before anything opens the brain. Finishes what an earlier, cut repair left, whatever the settings say now.
 * Returns a line for the log, or null when there was nothing to do.
 */
export async function repairStrayDatabase(ctx: Ctx, deps: StrayDatabaseDeps = {}): Promise<string | null> {
  const config = readJsonObject(brainConfigPath(ctx));
  if (config.state === "invalid") return "cannot tell which database the brain uses: its settings cannot be read; nothing was changed";
  if (config.state !== "ok") return null;
  // Overwriting or removing it would forget which folders still wait to be moved
  if (readJsonObject(reportPath(ctx)).state === "invalid") return `cannot tell what an earlier repair left: ${reportPath(ctx)} cannot be read; nothing was changed`;
  const settings = config.value;
  const pointed = typeof settings.database_path === "string" ? settings.database_path : null;
  const isAffected = !!pointed && isCheckCopyDatabase(ctx, pointed);
  const runner = deps.runner ?? ((target: Ctx) => makeGbrainRunner(target));
  const step = deps.step ?? (() => {});
  const earlier = readStrayDatabaseReport(ctx);
  const report: StrayDatabaseReport = { at: ctx.now().toISOString(), isRestored: true, database: pointed ?? "", candidates: [], kept: earlier?.kept ?? [] };
  let line: string | null = null;
  const stayed: string[] = [];
  if (isAffected) {
    const { real, candidates } = findRealDatabase(ctx);
    if (!real || !(await opens(ctx, settings, real, runner))) {
      saveReport(ctx, { ...report, isRestored: false, candidates });
      return `the brain's settings point into a backup's check folder (${pointed}); ${real ? `${real} did not open` : `the real database is not certain (${candidates.join(", ") || "none found"})`}; nothing was changed`;
    }
    step("opened");
    recordStrayFolders(ctx, report, pointed, step);
    const path = realpathSync(brainConfigPath(ctx));
    report.database = real;
    saveReport(ctx, report);
    writeJsonAtomic(path, { ...(JSON.parse(readFileSync(path, "utf8")) as Settings), database_path: real }, { private: true });
    step("switched");
    // A check cut off before it ended leaves a link to the brain: the link goes, only now that nothing uses it
    const copy = dirname(pointed!);
    if (lstatSync(copy, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(copy);
    moveStrayFolders(ctx, report, real, stayed, step);
    line = `the brain is back on ${real}`;
  } else {
    // Set right by hand since: the "nothing was changed" notice is over
    if (earlier?.isRestored === false) rmSync(reportPath(ctx), { force: true });
    const before = report.kept.length;
    recordStrayFolders(ctx, report, pointed, step);
    moveStrayFolders(ctx, report, pointed, stayed, step);
    if (!earlier && !report.kept.length) rmSync(reportPath(ctx), { force: true });
    if (report.kept.length > before) line = "kept a database written while the brain was in the wrong place";
  }
  const pending = report.kept.filter((entry) => !entry.isCounted).length;
  await countKeptPages(ctx, report, readJsonObjectOrEmpty(brainConfigPath(ctx)), runner, step);
  if (stayed.length) line = [line, ...stayed].filter(Boolean).join("; ");
  if (!pending) return line;
  return `${line ?? "finished an earlier repair"}; kept: ${report.kept.map((entry) => `${entry.folder} (${entry.pages ?? "?"} pages)`).join(", ")}`;
}

function readJsonObjectOrEmpty(path: string): Settings {
  const read = readJsonObject(path);
  return read.state === "ok" ? read.value : {};
}

/** Before anything opens the brain. A failure leaves the start going: every step can be taken again. */
export async function repairStrayDatabaseAtStart(ctx: Ctx, log: (line: string) => void): Promise<void> {
  try {
    const repaired = await repairStrayDatabase(ctx);
    if (repaired) log(repaired);
  } catch (error) {
    // The report and the folders hold where it stopped: the next start goes on from there
    log(`checking where the brain's database is failed: ${errorMessage(error)}`);
  }
}
