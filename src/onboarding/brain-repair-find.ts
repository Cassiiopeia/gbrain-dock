// Finds sources of Dock's own brain that are still recorded inside the folder it was copied from, and counts what a
// repair would copy and keep. Run with the server stopped. Nothing is written into either brain.

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { join, parse, relative, resolve, sep } from "node:path";
import { fixedDriveRoots, isUsbDrive } from "../maintenance/doc-discover-winapi.ts";
import { writeLogLine } from "../core/action-log.ts";
import { brainDir, inspectBrain } from "../core/brain.ts";
import { sha256, readJsonObject } from "../core/fsutil.ts";
import type { Ctx } from "../core/context.ts";
import type { GbrainRun, GbrainRunner } from "../core/gbrain.ts";
import { listSourceIds } from "../core/brain-rebind.ts";
import { m } from "../core/i18n.ts";
import { redactText } from "../core/redact.ts";
import { listFolders, within } from "../core/source-relocate.ts";
import { gbrainVersion } from "../backup/create.ts";
import { goneOriginal, isProvenCopy, isTestedForRebuild } from "./brain-rebuild.ts";
import { listFiles, LEDGER_FILE_NAME } from "./brain-import.ts";
import { IMPORT_FOLDER_NAME } from "./brain-repoint.ts";
import type { RebuiltFolder, RepairCounts, RepairRefusal, RepairSource } from "./brain-repair-record.ts";
import { isDockBrainHome } from "./dock-brain-home.ts";

/**
 * Page files gbrain names by itself, `\` doubled inside JSON too: in quotes; as a path, whose folders may hold spaces
 * (it ends at a colon, so the sentence around it stays); as a bare name.
 */
const PAGE_FILES = [
  /(["'])(?![A-Za-z]:)[^"'\n:]{0,400}?\.md\1/g,
  /(?:[A-Za-z]:(?=[\\/])|[^\s:"'<>|*?()[\]{},=]{0,200}[\\/])[^:"<>|*?\n]{0,400}?\.md(?![\p{L}\p{N}_])/gu,
  /[^\s\\/:"'<>|*?()[\]{},=]{1,200}\.md(?![\p{L}\p{N}_])/gu,
];
/** Characters read from each end of a long answer before anything is hidden: the patterns are slow on hundreds of KB. */
const LOG_READ = 32 * 1024;
const LOG_HEAD = 1000;
const LOG_TAIL = 3000;

/** Whole lines from both ends, so that no secret is cut in half; a line too long to read is only named. */
function ends(text: string): { head: string; tail: string; gap: number; skipped: number } {
  if (text.length <= 2 * LOG_READ) return { head: text, tail: "", gap: 0, skipped: 0 };
  const lines = text.split("\n");
  let from = 0;
  let to = lines.length;
  let skipped = 0;
  const take = (line: string, room: number, kept: string[]): number | null => {
    if (line.length > LOG_READ) {
      skipped += line.length;
      kept.push(`[long line left out: ${line.length} characters]`);
      return room;
    }
    if (line.length >= room) return null;
    kept.push(line);
    return room - line.length - 1;
  };
  const head: string[] = [];
  const tail: string[] = [];
  for (let room: number | null = LOG_READ; from < to && (room = take(lines[from]!, room, head)) !== null; ) from++;
  for (let room: number | null = LOG_READ; to > from && (room = take(lines[to - 1]!, room, tail)) !== null; ) to--;
  return { head: head.join("\n"), tail: tail.reverse().join("\n"), gap: lines.slice(from, to).join("\n").length, skipped };
}

/** What gbrain said about a command that failed, into the log: the card shows one plain sentence. No page names there. */
export function logFailure(ctx: Ctx, args: string[], run: GbrainRun): void {
  const pages = args.filter((part, at) => args[at - 1] === "--slug" || (at === 1 && args[0] === "get")).sort((a, b) => b.length - a.length);
  const { head, tail, gap, skipped } = ends(run.stderr.trim() || run.stdout.trim());
  const hidden = (part: string) => {
    for (const page of pages) part = part.replaceAll(page, "<page>");
    for (const file of PAGE_FILES) part = part.replace(file, "<page>");
    // Secrets are masked before the cut: half of one would not be recognised
    return redactText(part.replace(/("slug"\s*:\s*)"[^"\n]*"/g, '$1"<page>"'));
  };
  const [start, end] = [hidden(head), hidden(tail)];
  let said = [start, end].filter(Boolean).join("\n");
  // An export can print thousands of lines; gbrain's own error and its fix fit
  if (said.length > LOG_HEAD + LOG_TAIL) said = `${said.slice(0, LOG_HEAD)}\n[${said.length - LOG_HEAD - LOG_TAIL + gap + skipped} characters left out]\n${said.slice(-LOG_TAIL)}`;
  else if (gap) said = [start, `[${gap} characters left out]`, end].filter(Boolean).join("\n");
  let command = `gbrain ${args.join(" ")}`;
  for (const page of pages) command = command.replaceAll(page, "<page>");
  writeLogLine(ctx, "error", "brain-repair", `${command} exited ${run.exitCode}\n${said}`);
}

/** `gbrain`, with every command that fails logged; `ctx` is the app's own, also for commands on a copy of the brain. */
export const loggedRunner = (ctx: Ctx, gbrain: GbrainRunner): GbrainRunner => ({
  locate: () => gbrain.locate(),
  async run(args, opts) {
    const run = await gbrain.run(args, opts);
    if (run.exitCode !== 0) logFailure(ctx, args, run);
    return run;
  },
});

/** Only the built-in database of a brain Dock made: a shared database server's sources are another brain's too. */
export function isRepairable(ctx: Ctx): boolean {
  return isDockBrainHome(ctx, ctx.gbrainHome) && inspectBrain(ctx).engine === "pglite" && existsSync(join(brainDir(ctx), "content"));
}

export function assertRepairable(ctx: Ctx): void {
  if (!isRepairable(ctx)) throw new Error(m("brainRepair.error.notLocal"));
}

/** Putting back replaces the files of the local brain: never under a Dock that now uses another brain. */
export const isStillLocalBrain = (ctx: Ctx): boolean => isDockBrainHome(ctx, ctx.gbrainHome) && inspectBrain(ctx).engine !== "postgres";

/** A source folder's brain folder: what lies above `content/<brainId>/`. A source may itself be named content. */
export function brainFolderOf(folder: string): { original: string; brain: string } | null {
  const parts = resolve(folder).split(sep);
  let at = parts.length - 2;
  while (at >= 0 && !(parts[at] === "content" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(parts[at + 1]!))) at--;
  return at < 1 ? null : { original: parts.slice(0, at).join(sep), brain: parts[at + 1]! };
}

/** The brain folder `folder` lies in, when it lies in its `content` the way the brain in use has it. */
function originalOf(folder: string, copy: string): string | null {
  const found = brainFolderOf(folder);
  if (!found || !existsSync(join(copy, "content", found.brain))) return null;
  return existsSync(join(found.original, "config.json")) ? found.original : null;
}

export interface Outside {
  original: string;
  sources: RepairSource[];
  hasUnreachable: boolean;
  /** The folder is gone for good: it is made again for the moment of the repair. */
  goneFrom?: string;
  refused?: RepairRefusal;
}

/** `made`: the temporary folder of an earlier try, which is no sign that the old brain is back. */
export async function findOutsideSources(ctx: Ctx, gbrain: GbrainRunner, made?: RebuiltFolder): Promise<Outside | "unreachable" | null> {
  const copy = brainDir(ctx);
  const ledger = readJsonObject(join(ctx.stateDir, IMPORT_FOLDER_NAME, LEDGER_FILE_NAME));
  const imported = ledger.state === "ok" && typeof ledger.value.source === "string" ? ledger.value.source : null;
  let original: string | null = null;
  const missing: { id: string; folder: string }[] = [];
  let goneFrom: string | undefined;
  let refused: RepairRefusal | undefined;
  const sources: RepairSource[] = [];
  for (const { id, folder } of await listFolders(gbrain)) {
    if (within(copy, folder) !== null) continue;
    // A drive that is not connected may be the old brain's: it is looked at again at a later start
    const ours = made && within(made.container, folder) !== null ? { original: made.container, refused: null } : null;
    const gone = ours ?? (existsSync(folder) ? null : goneOriginal(ctx, copy, folder));
    if (!gone && !existsSync(folder)) {
      missing.push({ id, folder });
      continue;
    }
    const found = gone ? gone.original : imported && within(imported, folder) !== null ? imported : originalOf(folder, copy);
    if (!found || (original && resolve(found) !== resolve(original))) continue;
    original = found;
    if (gone) {
      goneFrom = found;
      refused ??= gone.refused ?? undefined;
    }
    sources.push({ id, from: folder, to: join(copy, within(found, folder)!) });
  }
  // A source outside `content` (a docs folder's own) went with the old brain: it is made again with the others
  let isUnreachable = false;
  for (const { id, folder } of missing) {
    const at = goneFrom === undefined ? null : within(goneFrom, folder);
    if (at !== null && isProvenCopy(copy, goneFrom!, folder)) sources.push({ id, from: folder, to: join(copy, at) });
    else isUnreachable = true;
  }
  if (goneFrom && !refused && !isTestedForRebuild(await gbrainVersion(gbrain))) refused = "version";
  return original ? { original, sources, hasUnreachable: isUnreachable, goneFrom, refused } : isUnreachable ? "unreachable" : null;
}

/** Page files as gbrain writes them from the database, by their path inside the source folder. */
export async function exportPages(gbrain: GbrainRunner, ctx: Ctx, source: string): Promise<Map<string, string>> {
  // Named by the process: the next start removes what a killed one left (removeLeftCounts)
  const folder = join(realpathSync(ctx.stateDir), "run", `repair-export-${process.pid}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  try {
    const run = await gbrain.run(["export", "--source", source, "--dir", folder], { timeoutMs: 1_800_000 });
    if (run.exitCode !== 0) throw new Error(`gbrain export --source ${source} exited ${run.exitCode}`);
    // gbrain also writes a status file of the export itself
    return new Map(listFiles(folder, () => false).filter((path) => path.endsWith(".md")).map((path) => [relative(folder, path), readFileSync(path, "utf8")]));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** One hash per page of a source: equal before and after means the database was not changed. */
export const pageHashes = (pages: Map<string, string>): string => sha256([...pages].map(([path, text]) => `${path}\n${sha256(text)}`).sort().join("\n"));

/** The pages of every source, each named `<source>/<path>`. */
export async function allPages(gbrain: GbrainRunner, ctx: Ctx): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  for (const id of await listSourceIds(gbrain)) for (const [name, text] of await exportPages(gbrain, ctx, id)) pages.set(`${id}/${name}`, text);
  return pages;
}

/** The pages `now` has that `before` lacks or says otherwise. */
export const changedPages = (now: Map<string, string>, before: Map<string, string>): [string, string][] =>
  [...now].filter(([name, page]) => !before.has(name) || meaning(before.get(name)!) !== meaning(page));

/** How a page file is named to the person: its source and slug. */
export const pageLabel = (source: string, name: string): string => `${source}/${name.slice(0, -".md".length).replaceAll("\\", "/")}`;

/** Frontmatter key order and line endings differ between a written page file and an export. */
function meaning(text: string): string {
  const unix = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(unix);
  if (!match) return unix.trim();
  let head: unknown = match[1];
  try {
    const parsed = Bun.YAML.parse(match[1]!) as Record<string, unknown>;
    head = Object.keys(parsed).sort().map((key) => [key, parsed[key]]);
  } catch {
    // Frontmatter someone broke by hand: compared as text, so it counts as different
  }
  return JSON.stringify([head, match[2]!.trim()]);
}

/** The pages whose file in `folder` is missing or says something else than the database. */
export const differing = (pages: Map<string, string>, folder: string): string[] =>
  [...pages].flatMap(([name, page]) => (existsSync(join(folder, name)) && meaning(readFileSync(join(folder, name), "utf8")) === meaning(page) ? [] : [name]));

export const sameBytes = (a: string, b: string) => existsSync(b) && sha256(readFileSync(a)) === sha256(readFileSync(b));

function isSameFile(a: string, b: string): boolean {
  if (!existsSync(a) || !existsSync(b)) return false;
  const [one, other] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })];
  return one.ino === other.ino && one.dev === other.dev;
}

/**
 * Finds which of `names` a file of `folder` is. Windows and macOS take names that differ only in letter case for one
 * file, macOS also those that differ only in how a letter is composed; the disk itself is asked which.
 */
export function nameLookup(names: Iterable<string>, folder: string): (file: string) => string | undefined {
  const exact = new Set(names);
  const alike = (name: string) => name.normalize("NFC").toLowerCase();
  const byLikeness = new Map([...exact].map((name) => [alike(name), name]));
  return (file) => {
    if (exact.has(file)) return file;
    const name = byLikeness.get(alike(file));
    return name !== undefined && isSameFile(join(folder, file), join(folder, name)) ? name : undefined;
  };
}

/** Names gbrain never reads as pages; below the root one of them with frontmatter is a page all the same. */
const SKIPPED_NAMES = new Set(["schema.md", "index.md", "log.md", "README.md", "RESOLVER.md"]);

/** Entries that are neither a file nor a folder; a link is not looked into. */
export function countLinks(folder: string): number {
  return readdirSync(folder).reduce((total, name) => {
    const stat = lstatSync(join(folder, name));
    return total + (stat.isDirectory() ? countLinks(join(folder, name)) : stat.isFile() ? 0 : 1);
  }, 0);
}

/** The page files of a source folder: not gbrain's own skill pack (listed in its skillpack.json), marks or scaffolding. */
export function pageFiles(folder: string): string[] {
  const pack = readJsonObject(join(folder, "skillpack.json"));
  const value = (pack.state === "ok" ? pack.value : {}) as { provenance?: { sha256?: object }; shared_skills?: { skills?: { files?: { path: string }[] }[] } };
  const own = new Set([...Object.keys(value.provenance?.sha256 ?? {}), ...(value.shared_skills?.skills ?? []).flatMap((skill) => (skill.files ?? []).map((file) => file.path))]);
  return listFiles(folder, () => false).map((path) => relative(folder, path)).filter((name) => {
    const parts = name.split(sep);
    if (!name.endsWith(".md") || parts.some((part) => part.startsWith(".")) || own.has(parts.join("/"))) return false;
    if (parts.length === 1) return !SKIPPED_NAMES.has(name) && name !== "AGENTS.md" && name !== "CLAUDE.md";
    return !SKIPPED_NAMES.has(parts.at(-1)!) || readFileSync(join(folder, name), "utf8").startsWith("---");
  });
}

/** Page files in `folder` that no page of the database has: deleted or renamed pages, or files never saved as one. */
export async function strayPages(gbrain: GbrainRunner, source: string, pages: Map<string, string>, folder: string, names = pageFiles(folder)): Promise<string[]> {
  const pageOf = nameLookup(pages.keys(), folder);
  const unknown = names.filter((name) => pageOf(name) === undefined);
  if (!unknown.length) return [];
  // A page that was imported from a file may keep its own file name: gbrain says which
  const kept = new Set<string>();
  for (const name of [...pages.keys()].filter((page) => !existsSync(join(folder, page)))) {
    const run = await gbrain.run(["get", name.slice(0, -".md".length).replaceAll("\\", "/"), "--source", source, "--json"], { timeoutMs: 300_000 });
    const path = (run.json as { source_path?: string } | null)?.source_path;
    if (run.exitCode !== 0) throw new Error(`gbrain get in source ${source} exited ${run.exitCode}`);
    if (path) kept.add(join(path));
  }
  const keptOf = nameLookup(kept, folder);
  return unknown.filter((name) => keptOf(name) === undefined);
}

/** The file the old one is about to be written over in the copy, when it says something else than it and the database. */
export function isLostByCopy(page: string | undefined, from: string, to: string, name: string): boolean {
  if (name.split(sep).at(-1)!.startsWith(".") || !existsSync(join(to, name)) || sameBytes(join(from, name), join(to, name))) return false;
  if (page === undefined) return true;
  const inCopy = meaning(readFileSync(join(to, name), "utf8"));
  return inCopy !== meaning(page) && inCopy !== meaning(readFileSync(join(from, name), "utf8"));
}

/** Whether `folder` is on a drive that can go away: external or network. */
export function isOnDriveThatCanGo(ctx: Ctx, folder: string): boolean {
  if (folder.startsWith("\\\\") || folder.startsWith("//")) return true;
  if (process.platform === "win32") {
    const drive = parse(folder).root;
    // A USB disk is often reported as a fixed one
    return !ctx.isolated && (!fixedDriveRoots().some((root) => resolve(root).toLowerCase() === drive.toLowerCase()) || isUsbDrive(drive[0]!));
  }
  try {
    return statSync(folder).dev !== statSync(ctx.home).dev;
  } catch {
    // Cannot be read now: its drive has just gone
    return true;
  }
}

export async function countRepair(ctx: Ctx, gbrain: GbrainRunner, sources: RepairSource[], isGone = false): Promise<{ counts: RepairCounts; pages: number; names: string[]; isOldAway: boolean }> {
  assertRepairable(ctx);
  gbrain = loggedRunner(ctx, gbrain);
  const names = new Set<string>();
  let total = 0;
  const counts: RepairCounts = { files: 0, differ: 0, onlyOld: 0, stale: 0, links: 0 };
  for (const listed of sources) {
    // What is rebuilt from the copy holds the copy's files
    const source = isGone ? { ...listed, from: listed.to } : listed;
    const pages = await exportPages(gbrain, ctx, source.id);
    total += pages.size;
    counts.links += countLinks(source.from);
    const [pageOf, pageInCopy] = [nameLookup(pages.keys(), source.from), nameLookup(pages.keys(), source.to)];
    for (const path of listFiles(source.from, () => false)) {
      const name = relative(source.from, path);
      counts.files++;
      const pageName = pageOf(name) ?? name;
      const page = pages.get(pageName);
      const isOldDifferent = page !== undefined && meaning(readFileSync(path, "utf8")) !== meaning(page);
      const isCopyLost = existsSync(source.to) && isLostByCopy(pages.get(pageInCopy(name) ?? name), source.from, source.to, name);
      counts.differ += Number(isOldDifferent) + Number(isCopyLost);
      if ((isOldDifferent || isCopyLost) && name.endsWith(".md")) names.add(pageLabel(source.id, pageName));
    }
    counts.onlyOld += (await strayPages(gbrain, source.id, pages, source.from)).filter((name) => !sameBytes(join(source.from, name), join(source.to, name))).length;
    if (existsSync(source.to)) counts.stale += (await strayPages(gbrain, source.id, pages, source.to)).filter((name) => !existsSync(join(source.from, name))).length;
  }
  return { counts, pages: total, names: [...names].sort(), isOldAway: sources.some((source) => isOnDriveThatCanGo(ctx, source.from)) };
}

/**
 * How long the repair keeps the brain away, in whole minutes; 0 for less than one. From two measured runs, about
 * 40 s for a handful of pages and 125 s for 3,000, the backup and the comparison of its pages included.
 */
export const repairMinutes = (pages: number): number => {
  const seconds = 40 + (pages * (125 - 40)) / 3000;
  return seconds < 60 ? 0 : Math.ceil(seconds / 60);
};
