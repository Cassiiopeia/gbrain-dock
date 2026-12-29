// Subfolders a docs folder leaves out: the folder is held back while they hold files gbrain would take, and pages that
// came from them earlier are listed. Nothing is deleted.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AppConfig } from "../core/config.ts";
import type { LeftOutPages } from "../core/contract-left-out.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { excludedPath, leftOutKey, scanFolder, unreadableText } from "./folder-read.ts";
import { importRoot, ingestTargets, markUnreadable, readIngestState, runImportStep, targetKey, updateState, type IngestStateEntry, type IngestTarget, type TargetPlan, type runCliStep } from "./ingest.ts";

/** gbrain's own cap on one find_pages answer for a local caller. */
const FIND_LIMIT = 500;
/** Each call starts gbrain anew, so one folder is allowed only this many; past them the count is "at least". */
const MAX_FINDS = 10;
const MAX_PAGE_READS = 20;
const SHOWN_PATHS = 100;
const TIMEOUT_MS = 60_000;

const planned = (plan: TargetPlan): IngestTarget[] => [...plan.changed, ...plan.unchanged, ...plan.unreadable];
/** The entries whose documents must stay out: the old copy folder is not one of them. */
const ownExclude = (target: IngestTarget) => target.exclude.filter((entry) => entry !== target.fromCopy);

export const hasLeftOut = (plan: TargetPlan): boolean => planned(plan).some((target) => ownExclude(target).length);

function setEntry(ctx: Ctx, target: IngestTarget, patch: Partial<IngestStateEntry>): void {
  updateState(ctx, (targets) => {
    const key = targetKey(target);
    targets[key] = { ...(targets[key] ?? { source: target.source, folder: target.folder, fingerprint: "", importedAt: "" }), ...patch };
  });
}

/**
 * The import of one folder, looked at again before every start of gbrain: a retry comes after a wait, and a document may
 * have arrived in a left-out part meanwhile. Null when the folder is held back; that is recorded here.
 */
export async function importFolder(
  ctx: Ctx,
  issues: string[],
  step: { result: string; detail: string | null },
  target: IngestTarget,
  run: (args: string[]) => ReturnType<typeof runCliStep>,
): Promise<Awaited<ReturnType<typeof runCliStep>> | null> {
  const held = new Error("held back");
  const guarded = (args: string[]) => {
    const scan = scanFolder(target.folder, target);
    if (scan?.leftOut) {
      const reason = unreadableText(scan.leftOut);
      markUnreadable(ctx, target, reason, {});
      Object.assign(step, { result: "failed", detail: `${target.source}: ${target.folder}` });
      issues.push(`${target.folder}: ${reason}`);
      throw held;
    }
    if (scan?.copyDocs && !readIngestState(ctx)[targetKey(target)]?.isCopyNoticed) {
      issues.push(`${target.folder}: ${m("folder-read.copyIncluded", { path: target.fromCopy! })}`);
      setEntry(ctx, target, { isCopyNoticed: true });
    }
    return run(args);
  };
  const once = () => runImportStep(ctx.config as AppConfig, target, guarded);
  try {
    let outcome = await once();
    // A failure that is neither a timeout nor a stop by the user is often transient (the brain was still starting or stopping), so it gets one more try.
    if (!outcome.ok && !outcome.counts && outcome.result !== "timeout" && outcome.result !== "cancelled") outcome = await once();
    return outcome;
  } catch (e) {
    // Held back is an answer, already recorded with its reason; anything else is a real failure
    if (e === held) return null;
    throw e;
  }
}

/** Lists the pages of each folder that leaves something out, when the folder or its entries changed since the last list. */
export async function noteLeftOutPages(ctx: Ctx, gbrain: GbrainRunner, plan: TargetPlan, signal: AbortSignal | undefined, log: (line: string) => void): Promise<void> {
  const all = ingestTargets(ctx.config);
  for (const target of planned(plan)) {
    const exclude = ownExclude(target);
    if (!exclude.length || signal?.aborted) continue;
    const scan = scanFolder(target.folder, target);
    if (!scan) continue;
    const key = JSON.stringify([exclude, scan.fingerprint, scan.leftOut?.count ?? 0]);
    if (readIngestState(ctx)[targetKey(target)]?.leftOutKey === key) continue;
    const others = all.filter((other) => other.source === target.source && other.folder !== target.folder).map((other) => other.folder);
    try {
      setEntry(ctx, target, { leftOutPages: await findLeftOutPages(gbrain, target.source, target.folder, others, exclude), leftOutKey: key });
    } catch (e) {
      // Only the list is missing: the import and the other folders go on, and the next run asks again
      log(`left-out pages of ${target.folder}: ${errorMessage(e)}`);
    }
  }
}

/**
 * gbrain records a page's path below the folder it came from, not the folder. The files on disk settle whose it is; only
 * when they cannot (the file is gone, or another folder of the source holds the same path) is the page itself read.
 */
export async function findLeftOutPages(gbrain: GbrainRunner, source: string, folder: string, others: string[], exclude: string[]): Promise<LeftOutPages> {
  const call = async (name: string, args: object): Promise<Record<string, unknown>> => {
    const run = await gbrain.run(["call", name, JSON.stringify(args)], { timeoutMs: TIMEOUT_MS });
    if (run.exitCode !== 0 || !run.json) throw new Error(`gbrain ${name} exited ${run.exitCode}`);
    return run.json as Record<string, unknown>;
  };
  const under = exclude.map((entry) => excludedPath(folder, entry)).filter((path): path is string => path !== null);
  // gbrain matches the pattern against the path as recorded (backslashes on Windows): only the first name can be asked for
  const names = [...new Set(under.map((path) => path.split("/")[0]!.replace(/[[\]{}]/g, "?")))];
  const tail = leftOutKey(importRoot(folder)).replace(/\/+$/, "").split("/").slice(-2).join("/");
  const found = new Set<string>();
  const seen = new Set<string>();
  let isPartial = names.length > MAX_FINDS;
  let reads = 0;
  for (const name of names.slice(0, MAX_FINDS)) {
    const answer = await call("find_pages", { pattern: `${name}*`, source_id: source, limit: FIND_LIMIT });
    if (answer.complete === false) isPartial = true;
    for (const row of (answer.pages ?? []) as { slug: string; source_path?: string }[]) {
      const recorded = (row.source_path ?? "").replace(/\\/g, "/");
      const path = leftOutKey(recorded);
      if (seen.has(row.slug) || !under.some((part) => path === part || path.startsWith(`${part}/`))) continue;
      seen.add(row.slug);
      const isHere = existsSync(join(folder, recorded));
      const isElsewhere = others.some((other) => existsSync(join(other, recorded)));
      if (isHere && !isElsewhere) found.add(recorded);
      if (isHere !== isElsewhere) continue;
      if (reads >= MAX_PAGE_READS) {
        isPartial = true;
        continue;
      }
      reads++;
      let address = String((await call("get_page", { slug: row.slug, source_id: source })).source_uri ?? "");
      try {
        address = decodeURIComponent(address);
      } catch (e) {
        // A stray % in the recorded address: compared as it stands
        console.warn(`page address not decoded: ${errorMessage(e)}`);
      }
      if (leftOutKey(address).endsWith(`/${tail}/${path}`)) found.add(recorded);
    }
  }
  const paths = [...found].sort();
  return { count: paths.length, paths: paths.slice(0, SHOWN_PATHS), ...(isPartial ? { isPartial } : {}) };
}
