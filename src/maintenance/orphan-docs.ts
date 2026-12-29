// Documents of a docs folder whose file is gone. Only a page that import made, that nobody changed in the brain, and whose
// folder can be read and still holds documents is offered; whatever cannot be told is left alone. gbrain deletes softly,
// so each deletion is recorded and can be restored while gbrain holds the page. The user's files are never written.

import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { compareGbrainVersions, gbrainVersion } from "../backup/create.ts";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { ORPHAN_BATCH, type OrphanDoc, type OrphanRequest, type OrphanResult, type OrphanScan, type RemovedDoc } from "../core/contract-orphans.ts";
import { pathKey } from "../core/docs-folders.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { findGbrainCli, type GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { scanFolder } from "./folder-read.ts";
import { importRoot, ingestTargets, type IngestTarget } from "./ingest.ts";
import { WRITE_SOURCE } from "./memory-text.ts";

/** The oldest gbrain that deleting and restoring a document page was tried with. */
const VERIFIED_VERSION = "0.60.887.0";
const FIND_LIMIT = 500;
const MAX_FINDS = 40;
/** Pages read for one answer: each read starts gbrain anew. */
const MAX_PAGE_READS = 100;
const MAX_FAILURES_IN_A_ROW = 3;
const HOUR_MS = 3_600_000;
const TIMEOUT_MS = 60_000;
/** file:///C$/... is what import records for \\localhost\C$: gbrain refuses every write to such a page. */
const SHARE_ADDRESS = /^file:\/{3}[A-Za-z]\$\//i;

type Row = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : "");

async function call(gbrain: GbrainRunner, name: string, args: object): Promise<Row> {
  const run = await gbrain.run(["call", name, JSON.stringify(args)], { timeoutMs: TIMEOUT_MS });
  const answer = run.json as Row | null;
  if (run.exitCode !== 0 || !answer) throw new Error(`gbrain ${name} exited ${run.exitCode}: ${text(answer?.message) || (run.stderr || run.stdout).trim().split("\n")[0]}`);
  return answer;
}

/** Hours a deleted page stays restorable, as the installed gbrain states it; 0 when restoring cannot be relied on. */
export async function restoreHours(ctx: Ctx, gbrain: GbrainRunner): Promise<number> {
  const cli = findGbrainCli(ctx);
  if (!cli || compareGbrainVersions((await gbrainVersion(gbrain)) || "0", VERIFIED_VERSION) < 0) return 0;
  const guard = join(dirname(cli), "core", "destructive-guard.ts");
  if (!existsSync(guard)) return 0;
  return Number(/SOFT_DELETE_TTL_HOURS\s*=\s*(\d+)/.exec(readFileSync(guard, "utf8"))?.[1] ?? 0);
}

const realKey = (path: string): string => {
  try {
    return pathKey(realpathSync.native(path));
  } catch {
    // A folder that cannot be resolved is compared as written; it fails the readable check anyway
    return pathKey(path);
  }
};
const isInside = (parent: string, child: string): boolean => child === parent || child.startsWith(`${parent.replace(/[\\/]+$/, "")}${sep}`);

/** A missing folder, an unreadable one and an empty one may all be a drive that is not there. */
function isFolderThere(target: IngestTarget): boolean {
  const scan = scanFolder(target.folder, { extensions: target.extensions });
  return scan !== null && !scan.unreadable && scan.docCount > 0;
}

/** true only when the system says there is no such file, and no link lies on the way to it. */
export function isFileGone(folder: string, file: string): boolean {
  let at = folder;
  for (const part of relative(folder, dirname(file)).split(sep).filter(Boolean)) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return false;
    } catch (e) {
      // A part of the way that is simply not there: gone. Anything else (no access, a lost drive) is not judged
      return (e as NodeJS.ErrnoException).code === "ENOENT";
    }
  }
  try {
    statSync(file);
    return false;
  } catch (e) {
    // Only "no such file" counts as gone
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
}

interface Folders {
  /** Registered folders by source. */
  targets: IngestTarget[];
  /** Sources whose own directory is apart from every registered folder: only there a restore writes no file of the user's. */
  apart: Set<string>;
}

async function readFolders(ctx: Ctx, gbrain: GbrainRunner): Promise<Folders> {
  const targets = ingestTargets(ctx.config).filter((target) => target.source !== WRITE_SOURCE);
  const listed = await gbrain.run(["sources", "list", "--json"], { timeoutMs: TIMEOUT_MS });
  const sources = ((listed.json as { sources?: Row[] } | null)?.sources ?? []) as Row[];
  const registered = targets.map((target) => realKey(target.folder));
  const apart = new Set<string>();
  for (const source of sources) {
    if (!text(source.local_path)) continue;
    const own = realKey(text(source.local_path));
    if (!registered.some((folder) => isInside(folder, own) || isInside(own, folder))) apart.add(text(source.id));
  }
  return { targets, apart };
}

/** Where the file was, when the page is one to offer; "blocked" when gbrain could not delete it; null otherwise. */
export function judge(page: Row, sourceId: string, folders: Folders): { path: string; isBlocked: boolean } | null {
  const recorded = text(page.source_path).replace(/\\/g, "/");
  const address = text(page.source_uri);
  const tags = Array.isArray(page.tags) ? page.tags : [];
  if (page.origin !== "managed_file_import" || page.source_kind || page.ingested_via || text(page.timeline).trim() || tags.length) return null;
  if (!recorded || !address || !folders.apart.has(sourceId)) return null;
  const own = folders.targets.filter((target) => target.source === sourceId);
  // The same path in another registered folder of the source: the page may stand for that file
  if (own.some((target) => existsSync(join(target.folder, recorded)))) return null;
  if (SHARE_ADDRESS.test(address)) return { path: decodeURIComponent(address.slice("file:///".length)), isBlocked: true };
  let file: string;
  try {
    file = fileURLToPath(address);
  } catch {
    // An address that is no file path of this PC: the file cannot be looked for
    return null;
  }
  const tail = `${sep}${recorded.split("/").join(sep)}`;
  if (!pathKey(file).endsWith(pathKey(tail))) return null;
  const root = realKey(file.slice(0, -tail.length));
  const target = own.find((candidate) => realKey(importRoot(candidate.folder)) === root);
  if (!target || !isFolderThere(target) || !isFileGone(file.slice(0, -tail.length), file)) return null;
  return { path: file, isBlocked: false };
}

/** Slug and recorded path of every page of a source. One find_pages answer holds 500, so a larger source is asked by prefix. */
async function pathsOfSource(gbrain: GbrainRunner, source: string): Promise<{ rows: Row[]; isMore: boolean }> {
  const rows = new Map<string, Row>();
  let calls = 0;
  let isMore = false;
  let slugs: string[] | null = null;
  const ask = async (prefix: string): Promise<void> => {
    if (calls >= MAX_FINDS) {
      isMore = true;
      return;
    }
    calls++;
    const answer = await call(gbrain, "find_pages", { pattern: `${prefix.replace(/[[\]{}]/g, "?")}*`, source_id: source, limit: FIND_LIMIT });
    for (const row of (answer.pages ?? []) as Row[]) rows.set(text(row.slug), row);
    if (answer.complete !== false) return;
    slugs ??= ((await call(gbrain, "list_pages", { source_id: source, limit: 1_000_000 })) as unknown as Row[]).map((row) => text(row.slug));
    const next = new Set(slugs.filter((slug) => slug.startsWith(prefix) && slug.length > prefix.length).map((slug) => slug.slice(0, prefix.length + 1)));
    for (const longer of next) await ask(longer);
  };
  await ask("");
  return { rows: [...rows.values()], isMore };
}

const recordPath = (ctx: Ctx) => join(ctx.stateDir, "orphan-removals.json");

/** Deletions gbrain can still undo. */
export function readRemoved(ctx: Ctx): RemovedDoc[] {
  const read = readJsonObject(recordPath(ctx));
  const items = read.state === "ok" && Array.isArray(read.value.items) ? (read.value.items as RemovedDoc[]) : [];
  return items.filter((item) => Date.parse(item.until) > ctx.now().getTime());
}
const writeRemoved = (ctx: Ctx, items: RemovedDoc[]) => writeJsonAtomic(recordPath(ctx), { items });
const without = (items: RemovedDoc[], doc: { slug: string; sourceId: string }) => items.filter((item) => item.slug !== doc.slug || item.sourceId !== doc.sourceId);

export async function scanOrphans(ctx: Ctx, gbrain: GbrainRunner): Promise<OrphanScan> {
  const hours = await restoreHours(ctx, gbrain);
  const scan: OrphanScan = { isSupported: hours > 0, items: [], blocked: [], isMore: false, restoreHours: hours, removed: readRemoved(ctx) };
  if (!hours) return scan;
  const folders = await readFolders(ctx, gbrain);
  let reads = 0;
  for (const sourceId of new Set(folders.targets.map((target) => target.source))) {
    if (!folders.apart.has(sourceId)) continue;
    const own = folders.targets.filter((target) => target.source === sourceId);
    const found = await pathsOfSource(gbrain, sourceId);
    scan.isMore ||= found.isMore;
    for (const row of found.rows) {
      const recorded = text(row.source_path).replace(/\\/g, "/");
      if (!recorded || own.some((target) => existsSync(join(target.folder, recorded)))) continue;
      if (scan.items.length >= ORPHAN_BATCH || reads >= MAX_PAGE_READS) {
        scan.isMore = true;
        break;
      }
      reads++;
      const page = await call(gbrain, "get_page", { slug: text(row.slug), source_id: sourceId });
      const verdict = judge(page, sourceId, folders);
      if (!verdict) continue;
      const doc: OrphanDoc = { slug: text(row.slug), sourceId, title: text(page.title) || text(row.slug), path: verdict.path };
      (verdict.isBlocked ? scan.blocked : scan.items).push(doc);
    }
  }
  return scan;
}

function checkRequest(request: OrphanRequest): OrphanRequest["items"] {
  const items = Array.isArray(request?.items) ? request.items.filter((item) => text(item?.slug) && text(item?.sourceId)) : [];
  if (!items.length || items.length > ORPHAN_BATCH) throw new DockError("bad_request", `between 1 and ${ORPHAN_BATCH} documents at a time`);
  return items;
}

/** Deletes one by one, each looked at again right before; stops after several failures in a row. */
export async function deleteOrphans(ctx: Ctx, gbrain: GbrainRunner, request: OrphanRequest, log: (line: string) => void = () => {}): Promise<OrphanResult> {
  const items = checkRequest(request);
  const hours = await restoreHours(ctx, gbrain);
  if (!hours) throw new Error(m("orphans.unsupported"));
  const result: OrphanResult = { done: 0, failures: [], isStopped: false };
  let inARow = 0;
  for (const { slug, sourceId } of items) {
    if (inARow >= MAX_FAILURES_IN_A_ROW) {
      result.isStopped = true;
      break;
    }
    let title = slug;
    try {
      const page = await call(gbrain, "get_page", { slug, source_id: sourceId });
      title = text(page.title) || slug;
      // Folders and sources are read again each time: a drive can go away while the list is on screen
      const verdict = judge(page, sourceId, await readFolders(ctx, gbrain));
      if (!verdict || verdict.isBlocked) {
        result.failures.push({ slug, title, reason: m(verdict ? "orphans.shareAddress" : "orphans.changed") });
        continue;
      }
      const now = ctx.now().getTime();
      // Recorded before the call: after a power cut the page can still be restored from the screen
      writeRemoved(ctx, [...without(readRemoved(ctx), { slug, sourceId }), { slug, sourceId, title, path: verdict.path, at: new Date(now).toISOString(), until: new Date(now + hours * HOUR_MS).toISOString() }]);
      await call(gbrain, "delete_page", { slug, source_id: sourceId, expected_revision: text(page.revision), request_id: randomUUID() });
      log(`deleted a document without a file: ${sourceId}:${slug}`);
      result.done++;
      inARow = 0;
    } catch (e) {
      // Out of the record only when the page is seen to be there still: a lost answer may hide a deletion
      const isThere = await call(gbrain, "get_page", { slug, source_id: sourceId }).then(() => true, () => false);
      if (isThere) writeRemoved(ctx, without(readRemoved(ctx), { slug, sourceId }));
      log(`document ${sourceId}:${slug} not deleted: ${errorMessage(e)}`);
      result.failures.push({ slug, title, reason: m("orphans.deleteFailed") });
      inARow++;
    }
  }
  return result;
}

/** Restores recorded deletions; one gbrain no longer holds is reported and stays listed until its time ends. */
export async function restoreOrphans(ctx: Ctx, gbrain: GbrainRunner, request: OrphanRequest, log: (line: string) => void = () => {}): Promise<OrphanResult> {
  const result: OrphanResult = { done: 0, failures: [], isStopped: false };
  let inARow = 0;
  for (const wanted of checkRequest(request)) {
    const doc = readRemoved(ctx).find((item) => item.slug === wanted.slug && item.sourceId === wanted.sourceId);
    if (!doc) continue;
    if (inARow >= MAX_FAILURES_IN_A_ROW) {
      result.isStopped = true;
      break;
    }
    try {
      const page = await call(gbrain, "get_page", { slug: doc.slug, source_id: doc.sourceId, include_deleted: true });
      // Not deleted after all (the answer to the deletion was lost before it happened): nothing to do
      if (page.deleted_at) await call(gbrain, "restore_page", { slug: doc.slug, source_id: doc.sourceId, expected_revision: text(page.revision), request_id: randomUUID() });
      writeRemoved(ctx, without(readRemoved(ctx), doc));
      log(`restored a document: ${doc.sourceId}:${doc.slug}`);
      result.done++;
      inARow = 0;
    } catch (e) {
      // gbrain no longer holds it, or refused: said on the screen, the others go on
      log(`document ${doc.sourceId}:${doc.slug} not restored: ${errorMessage(e)}`);
      result.failures.push({ slug: doc.slug, title: doc.title, reason: m("orphans.restoreFailed") });
      inARow++;
    }
  }
  return result;
}
