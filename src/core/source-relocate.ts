// A copied brain keeps the source folders its database recorded, and the ones inside the folder it was copied from
// still exist there, so gbrain goes on writing page files into the original. They are moved to the same place inside
// the copy with gbrain's own transfer (never by writing into its database), with the server stopped.

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { refuseDatabaseServer } from "./brain-database.ts";
import { sourceFolderOf, transferSource } from "./brain-rebind.ts";
import { DockError } from "./contract.ts";
import type { GbrainRunner } from "./gbrain.ts";
import { m } from "./i18n.ts";
import { isSameFile } from "./same-file.ts";

/** The file system's own spelling: an 8.3 short name or a junction must not hide that a folder lies inside another. */
function spelled(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    // Only "not there" goes up to the parent: a folder that cannot be looked at may be inside, so no switch
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    // Not there: spelled as the nearest parent that is
    return dirname(path) === path ? path : join(spelled(dirname(path)), basename(path));
  }
}

/** The path within `folder`; null when it lies elsewhere (another drive gives an absolute answer). */
export function within(folder: string, path: string): string | null {
  const rest = relative(spelled(folder), spelled(path));
  // A folder may itself be named "..notes"
  return rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest) ? null : rest;
}

export async function listFolders(gbrain: GbrainRunner): Promise<{ id: string; folder: string }[]> {
  const run = await gbrain.run(["sources", "list", "--json"], { timeoutMs: 300_000 });
  const sources = (run.json as { sources?: unknown } | null)?.sources;
  if (run.exitCode !== 0 || !Array.isArray(sources)) throw new Error(`gbrain sources list exited ${run.exitCode}`);
  return (sources as { id: string; local_path?: string | null }[]).flatMap((source) => (source.local_path ? [{ id: source.id, folder: source.local_path }] : []));
}

/**
 * Moves every source folder of the copy that lies inside `original` to the same place in `copy` and reads each one back.
 * Returns the moved source ids; throws when any of them is not proven to be inside the copy.
 */
export async function moveSourcesIntoCopy(gbrain: GbrainRunner, original: string, copy: string, env: Record<string, string | undefined>): Promise<string[]> {
  // A copy that shares a database server with the original must never have its sources moved: they are the original's
  refuseDatabaseServer(copy, env);
  try {
    const inside = (await listFolders(gbrain)).flatMap((source) => {
      const rest = within(copy, source.folder) === null ? within(original, source.folder) : null;
      return rest === null ? [] : [{ ...source, rest, target: join(copy, rest) }];
    });
    for (const source of inside) {
      if (!existsSync(source.target)) throw new Error(m("brain.copy.sourceFolderMissing", { source: source.id, folder: source.folder }));
      await transferSource(gbrain, source.id, source.target);
    }
    // Read back after all of them: a later transfer must not have moved an earlier one
    const listed = new Map((await listFolders(gbrain)).map((source) => [source.id, source.folder]));
    for (const source of inside) {
      const bound = await sourceFolderOf(gbrain, source.id);
      const paths = [listed.get(source.id), ...(bound === null ? [] : [bound])];
      if (paths.some((path) => !path || !isSameFile(path, source.target))) throw new Error(`${source.id}: still recorded outside the copy`);
    }
    return inside.map((source) => source.id);
  } catch (error) {
    throw new DockError("internal", m("brain.copy.sourcesNotMoved", { reason: error instanceof Error ? error.message : String(error) }));
  }
}
