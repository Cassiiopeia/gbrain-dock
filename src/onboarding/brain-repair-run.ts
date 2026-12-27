// Moves the sources of a copied brain into the copy. The database is the truth: the old folder is only read, its
// page files are copied over, and gbrain then writes every page file that says something else back from the database.
// Every file the database does not have is kept in a dated folder. Run with the server stopped.
// Until it ends, the backup taken first is the way back.

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { createBackup, type BackupDeps } from "../backup/create.ts";
import { backupFolder, BRAIN_PART } from "../backup/store.ts";
import { brainDir } from "../core/brain.ts";
import { listSourceIds, rebindSource, sourceFolderOf, transferSource } from "../core/brain-rebind.ts";
import type { Ctx } from "../core/context.ts";
import { stamp } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { within } from "../core/source-relocate.ts";
import { freeBytesAt } from "../uninstall/backup.ts";
import { gbrainLockProbe, measureFolder, type LockProbe } from "./brain-discovery.ts";
import { listFiles } from "./brain-import.ts";
import { differing, exportPages, findOutsideSources, isLostByCopy, pageHashes, strayPages } from "./brain-repair-find.ts";
import { readRepair, writeRepair, type RepairCounts, type RepairRecord, type RepairSource, type RepairStep } from "./brain-repair-record.ts";

export interface RepairDeps {
  runner: BackupDeps["runner"];
  probe?: LockProbe;
  freeBytes?: (path: string) => number | null;
}

/** A name nothing is at yet: nothing kept is ever written over. */
function unused(path: string): string {
  let free = path;
  for (let i = 2; existsSync(free); i++) free = `${path}-${i}`;
  return free;
}

function keep(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, unused(to));
}

/** Refuses before anything is written: the old brain open in another program, or too little room. */
async function refuseUnready(ctx: Ctx, deps: RepairDeps, original: string, sources: RepairSource[]): Promise<void> {
  if ((await (deps.probe ?? gbrainLockProbe(ctx))(original)).isInUse !== false) throw new Error(m("brainRepair.error.oldInUse", { folder: original }));
  // The backup and its opened copy, the copied files and the kept ones
  const needed = 3 * measureFolder(brainDir(ctx)).sizeBytes + 2 * sources.reduce((total, source) => total + measureFolder(source.from).sizeBytes, 0);
  const free = (deps.freeBytes ?? freeBytesAt)(ctx.stateDir);
  if (free !== null && free < needed) throw new Error(m("brainRepair.error.space", { needed: Math.ceil(needed / 1e6), free: Math.floor(free / 1e6) }));
}

interface Drift {
  affected: number;
  preview_hash?: string;
  failed: unknown[];
}

/** Pages named in one command line. */
const SLUGS_PER_RUN = 50;

/** gbrain's own repair of these pages' files with the database winning; only a preview without `apply`. */
async function fileDrift(deps: RepairDeps, ctx: Ctx, source: string, names: string[], apply?: string): Promise<Drift> {
  const slugs = names.flatMap((name) => ["--slug", name.slice(0, -".md".length).replaceAll("\\", "/")]);
  const args = ["repair", "file-drift", "--source", source, ...slugs, "--prefer", "database", ...(apply ? ["--apply", "--expect", apply, "--yes"] : []), "--brain", "host", "--json"];
  const run = await deps.runner(ctx).run(args, { timeoutMs: 1_800_000 });
  const result = (run.json as { results?: Drift[] } | null)?.results?.[0];
  if (run.exitCode !== 0 || !result || result.failed.length) throw new Error(`gbrain repair file-drift --source ${source} exited ${run.exitCode}: ${(run.stderr.trim() || run.stdout.trim()).split(/\r?\n/).slice(-2).join(" | ")}`);
  return result;
}

const groups = (names: string[]) => Array.from({ length: Math.ceil(names.length / SLUGS_PER_RUN) }, (_, at) => names.slice(at * SLUGS_PER_RUN, (at + 1) * SLUGS_PER_RUN));

/** One source: the old files into the copy, gbrain's transfer, then the database's text over what differs. */
async function moveSource(ctx: Ctx, deps: RepairDeps, source: RepairSource, kept: string, counts: RepairCounts, onStep: (step: RepairStep) => void): Promise<void> {
  const gbrain = deps.runner(ctx);
  onStep("read");
  const before = await exportPages(gbrain, ctx, source.id);
  const hash = pageHashes(before);
  const olds = listFiles(source.from, () => false).map((path) => relative(source.from, path));
  onStep("copy");
  mkdirSync(source.to, { recursive: true });
  counts.files += olds.length;
  for (const name of olds) {
    if (!isLostByCopy(before, source.from, source.to, name)) continue;
    keep(join(source.to, name), join(kept, source.id, "replaced-in-copy", name));
    counts.differ++;
  }
  cpSync(source.from, source.to, { recursive: true });
  // gbrain takes over a folder only with exactly the files of the old one: what the copy alone has goes to the kept folder
  const strays = new Set(await strayPages(gbrain, source.id, before, source.to));
  for (const path of listFiles(source.to, () => false)) {
    const name = relative(source.to, path);
    if (olds.includes(name) || name.split(sep).some((part) => part.startsWith("."))) continue;
    // A page deleted or renamed since the import, or one whose file the old folder lost
    keep(path, join(kept, source.id, strays.has(name) ? "not-in-brain" : "replaced-in-copy", name));
    rmSync(path);
    if (strays.has(name)) counts.stale++;
  }
  onStep("switch");
  await transferSource(gbrain, source.id, source.to);
  const bound = await sourceFolderOf(gbrain, source.id);
  if (bound !== null && within(source.to, bound) === null) throw new Error(`${source.id}: still recorded outside the copy`);
  onStep("compare");
  // Files only the old folder has: they stay there, and the copy just made of them goes to the kept folder
  for (const name of await strayPages(gbrain, source.id, before, source.to)) {
    keep(join(source.to, name), join(kept, source.id, name));
    rmSync(join(source.to, name));
    counts.onlyOld++;
  }
  // Every page is compared here; gbrain then writes the database's text over each file that does not say it
  const different = differing(before, source.to);
  for (const name of different) {
    if (!existsSync(join(source.from, name))) continue;
    keep(join(source.from, name), join(kept, source.id, name));
    counts.differ++;
  }
  for (const names of groups(different)) {
    const drift = await fileDrift(deps, ctx, source.id, names);
    if (drift.affected) await fileDrift(deps, ctx, source.id, names, drift.preview_hash);
  }
  onStep("check");
  for (const names of groups(differing(before, source.to))) {
    const left = await fileDrift(deps, ctx, source.id, names);
    if (left.affected) throw new Error(`${source.id}: ${left.affected} page files still differ from the database`);
  }
  if (pageHashes(await exportPages(gbrain, ctx, source.id)) !== hash) throw new Error(`${source.id}: the pages are not what they were before the repair`);
}

/** Puts the brain back as the backup of this repair has it. What was there is kept, never deleted; safe to run again. */
export async function putBrainBack(ctx: Ctx, deps: RepairDeps, record: RepairRecord): Promise<void> {
  const saved = join(backupFolder(ctx, record.backup!), BRAIN_PART);
  const brain = brainDir(ctx);
  const aside = join(record.kept!, "unfinished-repair");
  mkdirSync(aside, { recursive: true });
  for (const name of readdirSync(saved)) {
    if (existsSync(join(brain, name))) renameSync(join(brain, name), unused(join(aside, name)));
    cpSync(join(saved, name), join(brain, name), { recursive: true, verbatimSymlinks: true });
  }
  // Sources already inside the brain folder are new directories now
  const gbrain = deps.runner(ctx);
  for (const id of await listSourceIds(gbrain)) {
    const bound = await sourceFolderOf(gbrain, id);
    if (bound === null || within(brain, bound) === null) continue;
    const rebound = await rebindSource(gbrain, id);
    if (rebound.outcome === "failed") throw new Error(`${id}: ${rebound.detail}`);
  }
}

/** After a failure or a cut: the brain is put back and the record says which of the two states is left. */
export async function endUnfinished(ctx: Ctx, deps: RepairDeps, reason: string): Promise<RepairRecord> {
  const record = readRepair(ctx)!;
  const ended: RepairRecord = { ...record, phase: "failed", isChanging: false, step: undefined, reason };
  if (record.isChanging) {
    try {
      // Nothing is moved under a program that has the brain open: the screen says to close it
      const lock = await (deps.probe ?? gbrainLockProbe(ctx))(brainDir(ctx));
      if (lock.isInUse !== false) throw new Error(m("brainRepair.error.brainInUse", { program: lock.holder ? `${lock.holder.subcommand ?? "gbrain"}, pid ${lock.holder.pid}` : "gbrain" }));
      await putBrainBack(ctx, deps, record);
    } catch (error) {
      // Kept as changing: the server stays stopped and the screen offers to put it back
      Object.assign(ended, { phase: "putBackFailed", isChanging: true, reason: `${reason} · ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  writeRepair(ctx, ended);
  return ended;
}

/** The whole repair. Always ends with the record saying done, failed (brain as before) or putBackFailed. */
export async function runRepair(ctx: Ctx, deps: RepairDeps, onStep: (step: RepairStep) => void = () => {}): Promise<RepairRecord> {
  const gbrain = deps.runner(ctx);
  let record: RepairRecord = { ...readRepair(ctx)!, phase: "running", step: "backup", isChanging: false, reason: undefined };
  const step = (next: RepairStep) => {
    record = { ...record, step: next, isChanging: record.isChanging || next === "copy" };
    // Written before the step runs
    writeRepair(ctx, record);
    onStep(next);
  };
  try {
    step("backup");
    // Looked up again: the folders may have changed since they were shown
    const found = await findOutsideSources(ctx, gbrain);
    if (!found || found === "unreachable") throw new Error(m("brainRepair.error.gone"));
    record = { ...record, sources: found.sources, hasUnreachable: found.hasUnreachable };
    await refuseUnready(ctx, deps, found.original, found.sources);
    const backup = await createBackup(ctx, { runner: deps.runner, runJob: (_label, run) => run() });
    const kept = unused(join(ctx.stateDir, "kept", `brain-repair-${stamp(ctx.now())}`));
    mkdirSync(kept, { recursive: true });
    record = { ...record, backup: backup.name, kept };
    // What was really copied and kept, in place of what was counted beforehand
    const counts: RepairCounts = { files: 0, differ: 0, onlyOld: 0, stale: 0 };
    for (const source of found.sources) await moveSource(ctx, deps, source, kept, counts, step);
    record.counts = counts;
    record = { ...record, phase: "done", step: undefined, isChanging: false };
    writeRepair(ctx, record);
    return record;
  } catch (error) {
    // Ends in a state the screen can say: the brain as before, or the button that puts it back
    return endUnfinished(ctx, deps, error instanceof Error ? error.message : String(error));
  }
}
