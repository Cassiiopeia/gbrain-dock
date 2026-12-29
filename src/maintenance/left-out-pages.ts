// Which pages already in the brain came from the subfolders a docs folder leaves out. They are only listed.

import { errorMessage } from "../core/errors.ts";
import type { LeftOutPages } from "../core/contract-left-out.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { excludedPath, leftOutKey } from "./folder-read.ts";

/** gbrain's own cap on one find_pages answer for a local caller. */
const FIND_LIMIT = 500;
const SHOWN_PATHS = 100;
const TIMEOUT_MS = 60_000;

/** `root` is the folder as gbrain was given it: the recorded address of its pages holds that spelling. */
export async function findLeftOutPages(gbrain: GbrainRunner, source: string, root: string, exclude: string[]): Promise<LeftOutPages> {
  const call = async (name: string, args: object): Promise<Record<string, unknown>> => {
    const run = await gbrain.run(["call", name, JSON.stringify(args)], { timeoutMs: TIMEOUT_MS });
    if (run.exitCode !== 0 || !run.json) throw new Error(`gbrain ${name} exited ${run.exitCode}`);
    return run.json as Record<string, unknown>;
  };
  // Folders of one source can hold the same relative path, so the last two names of the folder are matched as well
  const tail = leftOutKey(root).replace(/\/+$/, "").split("/").slice(-2).join("/");
  const found = new Map<string, string>();
  let isPartial = false;
  for (const entry of exclude) {
    const under = excludedPath(root, entry);
    if (under === null) continue;
    // gbrain matches the pattern against the path as recorded (backslashes on Windows): only the first name can be asked for
    const answer = await call("find_pages", { pattern: `${under.split("/")[0]!.replace(/[[\]{}]/g, "?")}*`, source_id: source, limit: FIND_LIMIT });
    if (answer.complete === false) isPartial = true;
    for (const row of (answer.pages ?? []) as { slug: string; source_path?: string }[]) {
      const path = leftOutKey(row.source_path ?? "");
      if (found.has(row.slug) || !(path === under || path.startsWith(`${under}/`))) continue;
      const page = await call("get_page", { slug: row.slug, source_id: source });
      let address = String(page.source_uri ?? "");
      try {
        address = decodeURIComponent(address);
      } catch (e) {
        // A stray % in the recorded address: compared as it stands
        console.warn(`page address not decoded: ${errorMessage(e)}`);
      }
      if (leftOutKey(address).endsWith(`/${tail}/${path}`)) found.set(row.slug, row.source_path!.replace(/\\/g, "/"));
    }
  }
  const paths = [...found.values()].sort();
  return { count: paths.length, paths: paths.slice(0, SHOWN_PATHS), ...(isPartial ? { isPartial } : {}) };
}
