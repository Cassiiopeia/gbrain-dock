// Finds sources of Dock's own brain that are still recorded inside the folder it was copied from, and counts what a
// repair would copy and keep. Run with the server stopped. Nothing is written into either brain.

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { brainDir, inspectBrain } from "../core/brain.ts";
import { sha256, readJsonObject } from "../core/fsutil.ts";
import type { Ctx } from "../core/context.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { listFolders, within } from "../core/source-relocate.ts";
import { listFiles, LEDGER_FILE_NAME } from "./brain-import.ts";
import { IMPORT_FOLDER_NAME } from "./brain-repoint.ts";
import type { RepairCounts, RepairSource } from "./brain-repair-record.ts";
import { dockBrainHome } from "./dock-brain-home.ts";

/** Only the built-in database of a brain Dock made: a shared database server's sources are another brain's too. */
export function isRepairable(ctx: Ctx): boolean {
  return resolve(ctx.gbrainHome) === resolve(dockBrainHome(ctx)) && inspectBrain(ctx).engine === "pglite" && existsSync(join(brainDir(ctx), "content"));
}

/** The brain folder `folder` lies in, when it lies in its `content` the way the brain in use has it. */
function originalOf(folder: string, copy: string): string | null {
  const parts = resolve(folder).split(sep);
  const at = parts.lastIndexOf("content");
  if (at < 1 || !parts[at + 1] || !existsSync(join(copy, "content", parts[at + 1]!))) return null;
  const original = parts.slice(0, at).join(sep);
  return existsSync(join(original, "config.json")) ? original : null;
}

export async function findOutsideSources(ctx: Ctx, gbrain: GbrainRunner): Promise<{ original: string; sources: RepairSource[] } | "unreachable" | null> {
  const copy = brainDir(ctx);
  const ledger = readJsonObject(join(ctx.stateDir, IMPORT_FOLDER_NAME, LEDGER_FILE_NAME));
  const imported = ledger.state === "ok" && typeof ledger.value.source === "string" ? ledger.value.source : null;
  let original: string | null = null;
  let isUnreachable = false;
  const sources: RepairSource[] = [];
  for (const { id, folder } of await listFolders(gbrain)) {
    if (within(copy, folder) !== null) continue;
    // A drive that is not connected may be the old brain's: it is looked at again at a later start
    if (!existsSync(folder)) {
      isUnreachable = true;
      continue;
    }
    const found = imported && within(imported, folder) !== null ? imported : originalOf(folder, copy);
    if (!found || (original && resolve(found) !== resolve(original))) continue;
    original = found;
    sources.push({ id, from: folder, to: join(copy, within(found, folder)!) });
  }
  return original ? { original, sources } : isUnreachable ? "unreachable" : null;
}

/** Page files as gbrain writes them from the database, by their path inside the source folder. */
export async function exportPages(gbrain: GbrainRunner, ctx: Ctx, source: string): Promise<Map<string, string>> {
  const folder = mkdtempSync(join(realpathSync(ctx.stateDir), "brain-repair-export-"));
  try {
    const run = await gbrain.run(["export", "--source", source, "--dir", folder], { timeoutMs: 1_800_000 });
    if (run.exitCode !== 0) throw new Error(`gbrain export --source ${source} exited ${run.exitCode}`);
    return new Map(listFiles(folder, () => false).map((path) => [relative(folder, path), readFileSync(path, "utf8")]));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** One hash per page of a source: equal before and after means the database was not changed. */
export const pageHashes = (pages: Map<string, string>): string => sha256([...pages].map(([path, text]) => `${path}\n${sha256(text)}`).sort().join("\n"));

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

const sameBytes = (a: string, b: string) => existsSync(b) && sha256(readFileSync(a)) === sha256(readFileSync(b));

export async function countRepair(ctx: Ctx, gbrain: GbrainRunner, sources: RepairSource[]): Promise<RepairCounts> {
  const counts: RepairCounts = { files: 0, differ: 0, onlyOld: 0 };
  for (const source of sources) {
    const pages = await exportPages(gbrain, ctx, source.id);
    for (const path of listFiles(source.from, () => false)) {
      const name = relative(source.from, path);
      counts.files++;
      const page = pages.get(name);
      if (page !== undefined) counts.differ += meaning(readFileSync(path, "utf8")) === meaning(page) ? 0 : 1;
      // A file the copy already has byte for byte came with the import (skill pack, owner marks)
      else if (name.endsWith(".md") && !sameBytes(path, join(source.to, name))) counts.onlyOld++;
    }
  }
  return counts;
}

