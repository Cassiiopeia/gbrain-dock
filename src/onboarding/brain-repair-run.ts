// Moves the sources of a copied brain into the copy. The database is the truth: the old folder is only read, its
// page files are copied over, and gbrain then writes every page file that says something else back from the database.
// Every file the database does not have is kept in a dated folder. Run with the server stopped.
// Until it ends, the backup taken first is the way back.

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { createBackup, type BackupDeps } from "../backup/create.ts";
import { withOpenedCopy } from "../backup/open-copy.ts";
import { backupFolder, BRAIN_PART, COUNT_PREFIX, PARTIAL_SUFFIX, removeUnlessHoldingPages } from "../backup/store.ts";
import { brainDir } from "../core/brain.ts";
import { listSourceIds, rebindSource, sourceFolderOf, transferSource } from "../core/brain-rebind.ts";
import type { Ctx } from "../core/context.ts";
import { stamp } from "../core/fsutil.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { m } from "../core/i18n.ts";
import { within } from "../core/source-relocate.ts";
import { freeBytesAt } from "../uninstall/backup.ts";
import { gbrainLockProbe, measureFolder, type LockProbe } from "./brain-discovery.ts";
import { listFiles } from "./brain-import.ts";
import { planRebuild, rebuild, removeRebuilt } from "./brain-rebuild.ts";
import { allPages, assertRepairable, changedPages, countLinks, differing, exportPages, findOutsideSources, isLostByCopy, isStillLocalBrain, logFailure, loggedRunner, nameLookup, pageHashes, pageLabel, sameBytes, strayPages } from "./brain-repair-find.ts";
import { DIFFER_LIST_FILE, NAMES_SHOWN, readRepair, SAVED_FOLDER, UNFINISHED_FOLDER, writeRepair, type RepairCounts, type RepairRecord, type RepairSource, type RepairStep } from "./brain-repair-record.ts";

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

/**
 * Gives what the disk takes for `name` in `folder` exactly that spelling: gbrain compares the names letter by letter.
 * `checked` holds the folders that have been looked at.
 */
function spellAs(folder: string, name: string, checked: Set<string>): void {
  let parent = folder;
  for (const part of name.split(sep)) {
    const path = join(parent, part);
    if (!existsSync(path)) return;
    if (!checked.has(path) && !readdirSync(parent).includes(part)) {
      // Some disks ignore a rename that only changes the spelling
      const between = unused(join(parent, ".respelled"));
      renameSync(path, between);
      renameSync(between, path);
    }
    checked.add(path);
    parent = path;
  }
}

/**
 * Saves gbrain has taken and not written yet, in the whole brain. A transfer turns them into conflicts and their text
 * never reaches a page, so nothing is moved while one waits. A count that cannot be read is not taken as none.
 */
async function waitingSaves(deps: RepairDeps, ctx: Ctx): Promise<number> {
  const run = await deps.runner(ctx).run(["sources", "writer", "status", "--json"], { timeoutMs: 300_000 });
  const queue = (run.json as { queue?: unknown } | null)?.queue;
  if (run.exitCode !== 0 || !Array.isArray(queue)) throw new Error(`gbrain sources writer status exited ${run.exitCode}`);
  return queue.reduce((total: number, entry: { count?: unknown }) => total + Number(entry.count ?? 0), 0);
}

/** Refuses before anything is written: the old brain open in another program, saves still waiting, or too little room. */
async function refuseUnready(ctx: Ctx, deps: RepairDeps, original: string, sources: RepairSource[], isGone: boolean): Promise<void> {
  // With the old folder gone the brain to look at is the one in use: nothing else may have it open
  const looked = isGone ? brainDir(ctx) : original;
  if ((await (deps.probe ?? gbrainLockProbe(ctx))(looked)).isInUse !== false) throw new Error(m("brainRepair.error.oldInUse", { folder: looked }));
  const waiting = await waitingSaves(deps, ctx);
  if (waiting) throw new Error(m("brainRepair.error.savesWaiting", { count: waiting }));
  // The backup and its opened copy, the copied files and the kept ones
  const needed = 3 * measureFolder(brainDir(ctx)).sizeBytes + 2 * sources.reduce((total, source) => total + measureFolder(isGone ? source.to : source.from).sizeBytes, 0);
  const free = (deps.freeBytes ?? freeBytesAt)(ctx.stateDir);
  if (free !== null && free < needed) throw new Error(m("brainRepair.error.space", { needed: Math.ceil(needed / 1e6), free: Math.floor(free / 1e6) }));
}

interface Drift {
  affected: number;
  preview_hash?: string;
  failed: unknown[];
}

/** Files copied between two lines of progress on the screen. */
const PROGRESS_EVERY = 100;

/** Pages named in one command line. */
const SLUGS_PER_RUN = 50;

/** gbrain's own repair of these pages' files with the database winning; only a preview without `apply`. */
async function fileDrift(deps: RepairDeps, ctx: Ctx, source: string, names: string[], apply?: string): Promise<Drift> {
  const slugs = names.flatMap((name) => ["--slug", name.slice(0, -".md".length).replaceAll("\\", "/")]);
  const args = ["repair", "file-drift", "--source", source, ...slugs, "--prefer", "database", ...(apply ? ["--apply", "--expect", apply, "--yes"] : []), "--brain", "host", "--json"];
  const run = await deps.runner(ctx).run(args, { timeoutMs: 1_800_000 });
  const result = (run.json as { results?: Drift[] } | null)?.results?.[0];
  if (run.exitCode !== 0 || !result || result.failed.length) {
    // A command that exited 0 is not logged by the runner
    if (run.exitCode === 0) logFailure(ctx, args, run);
    let said = (run.stderr.trim() || run.stdout.trim()).split(/\r?\n/).slice(-2).join(" | ");
    // The reason goes into the app's log: no page names there
    for (const slug of slugs.filter((part) => part !== "--slug").sort((a, b) => b.length - a.length)) said = said.replaceAll(slug, "<page>");
    throw new Error(`gbrain repair file-drift --source ${source} exited ${run.exitCode}: ${said}`);
  }
  return result;
}

const groups = (names: string[]) => Array.from({ length: Math.ceil(names.length / SLUGS_PER_RUN) }, (_, at) => names.slice(at * SLUGS_PER_RUN, (at + 1) * SLUGS_PER_RUN));

/** One source: the old files into the copy, gbrain's transfer, then the database's text over what differs. */
async function moveSource(ctx: Ctx, deps: RepairDeps, source: RepairSource, kept: string, counts: RepairCounts, names: Set<string>, onStep: (step: RepairStep) => void, onProgress: (done: number, total: number) => void, isGone: boolean): Promise<void> {
  const gbrain = deps.runner(ctx);
  onStep("read");
  const before = await exportPages(gbrain, ctx, source.id);
  const hash = pageHashes(before);
  const olds = listFiles(source.from, () => false).map((path) => relative(source.from, path));
  const isOld = new Set(olds);
  onStep("copy");
  mkdirSync(source.to, { recursive: true });
  counts.files += olds.length;
  counts.links += countLinks(source.from);
  const copied = new Set(listFiles(source.to, () => false).map((path) => relative(source.to, path)));
  const checked = new Set<string>();
  const pageOf = nameLookup(before.keys(), source.to);
  // What the copy already had just as the old folder has it: not a file only the old folder has
  const inBoth = new Set<string>();
  for (const [at, name] of olds.entries()) {
    if (!copied.has(name)) spellAs(source.to, name, checked);
    const page = pageOf(name) ?? name;
    if (isLostByCopy(before.get(page), source.from, source.to, name)) {
      keep(join(source.to, name), join(kept, source.id, "replaced-in-copy", name));
      counts.differ++;
      if (name.endsWith(".md")) names.add(pageLabel(source.id, page));
    }
    if (sameBytes(join(source.from, name), join(source.to, name))) inBoth.add(name);
    mkdirSync(dirname(join(source.to, name)), { recursive: true });
    cpSync(join(source.from, name), join(source.to, name));
    if ((at + 1) % PROGRESS_EVERY === 0 || at + 1 === olds.length) onProgress(at + 1, olds.length);
  }
  // gbrain takes over a folder only with exactly the files of the old one: what the copy alone has goes to the kept folder
  const strays = new Set(await strayPages(gbrain, source.id, before, source.to));
  for (const path of listFiles(source.to, () => false)) {
    const name = relative(source.to, path);
    if (isOld.has(name) || name.split(sep).some((part) => part.startsWith("."))) continue;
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
    // A folder rebuilt from the copy has no file of its own: these are pages deleted since
    if (isGone) counts.stale++;
    // Counted as before the repair
    else if (!inBoth.has(name)) counts.onlyOld++;
  }
  // Every page is compared here; gbrain then writes the database's text over each file that does not say it
  const different = differing(before, source.to);
  for (const name of different) {
    if (!existsSync(join(source.from, name))) continue;
    keep(join(source.from, name), join(kept, source.id, name));
    counts.differ++;
    names.add(pageLabel(source.id, name));
  }
  for (const [at, group] of groups(different).entries()) {
    onProgress(at * SLUGS_PER_RUN, different.length);
    const drift = await fileDrift(deps, ctx, source.id, group);
    if (drift.affected) await fileDrift(deps, ctx, source.id, group, drift.preview_hash);
  }
  onStep("check");
  for (const group of groups(differing(before, source.to))) {
    const left = await fileDrift(deps, ctx, source.id, group);
    if (left.affected) throw new Error(`${source.id}: ${left.affected} page files still differ from the database`);
  }
  if (pageHashes(await exportPages(gbrain, ctx, source.id)) !== hash) throw new Error(`${source.id}: the pages are not what they were before the repair`);
}

/** Every page of the brain as its backup has it, read from a throwaway copy. */
async function backupPages(ctx: Ctx, deps: RepairDeps, backup: string): Promise<Map<string, string>> {
  // Named like a counting folder: what a killed process leaves is removed with those
  const work = join(gbrainBackupRoot(ctx), `${COUNT_PREFIX}${stamp(ctx.now())}-repair${PARTIAL_SUFFIX}`);
  mkdirSync(work, { recursive: true, mode: 0o700 });
  try {
    return await withOpenedCopy(ctx, join(backupFolder(ctx, backup), BRAIN_PART), work, (copyCtx) => allPages(deps.runner(copyCtx), ctx));
  } finally {
    removeUnlessHoldingPages(ctx, work, work);
  }
}

/** Before putting back: pages the brain has otherwise than its backup are written out. */
async function keepSaved(ctx: Ctx, deps: RepairDeps, record: RepairRecord): Promise<number> {
  const pages = changedPages(await allPages(deps.runner(ctx), ctx), await backupPages(ctx, deps, record.backup!));
  for (const [name, text] of pages) {
    const file = unused(join(record.kept!, SAVED_FOLDER, name));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return pages.length;
}

/** The same dependencies, with every gbrain command that fails logged. */
const logged = (ctx: Ctx, deps: RepairDeps): RepairDeps => ({ ...deps, runner: (of) => loggedRunner(ctx, deps.runner(of)) });

/** Puts the brain back as the backup of this repair has it. What was there is kept, never deleted; safe to run again. */
export async function putBrainBack(ctx: Ctx, deps: RepairDeps, record: RepairRecord): Promise<void> {
  const saved = join(backupFolder(ctx, record.backup!), BRAIN_PART);
  const brain = brainDir(ctx);
  const aside = join(record.kept!, UNFINISHED_FOLDER);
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

/** Removes the temporary folder of a repair, as far as it is still what was made; the record says what stays. */
export function removeMade(ctx: Ctx, record: RepairRecord): RepairRecord {
  if (!record.made) return record;
  const left = removeRebuilt(record.made);
  const cleared: RepairRecord = { ...record, left: left || undefined, made: left ? record.made : undefined };
  writeRepair(ctx, cleared);
  return cleared;
}

/** After a failure or a cut: the brain is put back and the record says which of the two states is left. */
export async function endUnfinished(ctx: Ctx, deps: RepairDeps, reason: string): Promise<RepairRecord> {
  deps = logged(ctx, deps);
  const record = readRepair(ctx)!;
  const ended: RepairRecord = { ...record, phase: "failed", isChanging: false, step: undefined, reason };
  if (record.isChanging) {
    try {
      if (!isStillLocalBrain(ctx)) throw new Error(m("brainRepair.error.otherBrain", { backup: record.backup! }));
      // Nothing is moved under a program that has the brain open: the screen says to close it
      const lock = await (deps.probe ?? gbrainLockProbe(ctx))(brainDir(ctx));
      if (lock.isInUse !== false) throw new Error(m("brainRepair.error.brainInUse", { program: lock.holder ? `${lock.holder.subcommand ?? "gbrain"}, pid ${lock.holder.pid}` : "gbrain" }));
      // Looked at once, and written down before anything is moved: after a cut the brain is half put back
      if (record.saved === undefined && !record.isSavedUnknown) {
        // A brain that cannot be read is put back all the same, and the screen says it was not looked at
        const seen = await keepSaved(ctx, deps, record).then((saved) => ({ saved }), () => ({ isSavedUnknown: true }));
        Object.assign(ended, seen);
        writeRepair(ctx, { ...record, ...seen });
      }
      await putBrainBack(ctx, deps, record);
    } catch (error) {
      // Kept as changing: the server stays stopped and the screen offers to put it back
      Object.assign(ended, { phase: "putBackFailed", isChanging: true, reason: `${reason} · ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  writeRepair(ctx, ended);
  // Only once the brain is back: until then the folder may be what a source is bound to
  return ended.phase === "failed" && ended.made ? removeMade(ctx, ended) : ended;
}

/** The whole repair. Always ends with the record saying done, failed (brain as before) or putBackFailed. */
export async function runRepair(ctx: Ctx, deps: RepairDeps, onStep: (step: RepairStep) => void = () => {}): Promise<RepairRecord> {
  assertRepairable(ctx);
  const plain = deps;
  deps = logged(ctx, deps);
  const gbrain = deps.runner(ctx);
  let record: RepairRecord = { ...readRepair(ctx)!, phase: "running", step: "backup", isChanging: false, reason: undefined, saved: undefined, isSavedUnknown: undefined, differNames: undefined, differTotal: undefined, goneFrom: undefined, refused: undefined, left: undefined };
  const step = (next: RepairStep) => {
    record = { ...record, step: next, progress: undefined, isChanging: record.isChanging || next === "copy" || next === "rebuild" };
    // Written before the step runs
    writeRepair(ctx, record);
    onStep(next);
  };
  try {
    step("backup");
    // Looked up again: the folders may have changed since they were shown
    const found = await findOutsideSources(ctx, gbrain, record.made);
    if (!found || found === "unreachable") throw new Error(m("brainRepair.error.gone"));
    record = { ...record, sources: found.sources, hasUnreachable: found.hasUnreachable, goneFrom: found.goneFrom, refused: found.refused };
    if (found.refused) throw new Error(m(`brainRepair.refused.${found.refused}`, { folder: found.original }));
    const isGone = found.goneFrom !== undefined;
    await refuseUnready(ctx, deps, found.original, found.sources, isGone);
    const backup = await createBackup(ctx, { runner: deps.runner, runJob: (_label, run) => run() });
    // The way back has to hold the pages themselves, not only as many of them
    if (pageHashes(await backupPages(ctx, deps, backup.name)) !== pageHashes(await allPages(gbrain, ctx))) throw new Error(m("brainRepair.error.backupDiffers"));
    const kept = unused(join(ctx.stateDir, "kept", `brain-repair-${stamp(ctx.now())}`));
    mkdirSync(kept, { recursive: true });
    record = { ...record, backup: backup.name, kept };
    // What was really copied and kept, in place of what was counted beforehand
    const counts: RepairCounts = { files: 0, differ: 0, onlyOld: 0, stale: 0, links: 0 };
    const progress = (done: number, total: number) => {
      record = { ...record, progress: { done, total } };
      writeRepair(ctx, record);
    };
    const names = new Set<string>();
    if (isGone) {
      // Written down before anything is made
      record = { ...record, made: record.made ?? planRebuild(brainDir(ctx), found.original, found.sources.map((source) => source.from)) };
      step("rebuild");
      rebuild(brainDir(ctx), record.made!, (made) => writeRepair(ctx, (record = { ...record, made })));
      for (const { id } of found.sources) {
        const rebound = await rebindSource(gbrain, id);
        if (rebound.outcome === "failed") throw new Error(`${id}: ${rebound.detail}`);
      }
    }
    for (const source of found.sources) await moveSource(ctx, deps, source, kept, counts, names, step, progress, isGone);
    // Asked, not tried with a save: each source is now written in the brain's own folder
    for (const source of isGone ? found.sources : []) {
      const bound = await sourceFolderOf(gbrain, source.id);
      if (bound !== null && within(brainDir(ctx), bound) === null) throw new Error(`${source.id}: still written in ${bound}`);
    }
    record.counts = counts;
    if (names.size) {
      const all = [...names].sort();
      writeFileSync(join(kept, DIFFER_LIST_FILE), `${all.join("\n")}\n`);
      record = { ...record, differNames: all.slice(0, NAMES_SHOWN), differTotal: all.length };
    }
    record = { ...record, phase: "done", step: undefined, progress: undefined, isChanging: false };
    // Done before the temporary folder is removed: a cut there undoes nothing, the next start removes the rest
    writeRepair(ctx, record);
    return removeMade(ctx, record);
  } catch (error) {
    // Ends in a state the screen can say: the brain as before, or the button that puts it back
    return endUnfinished(ctx, plain, error instanceof Error ? error.message : String(error));
  }
}
