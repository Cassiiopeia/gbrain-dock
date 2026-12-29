// A docs folder imports into a gbrain source (config.docsFolders[].source). gbrain refuses an import into a source
// that does not exist (unknown_source), so the sources the folders name are created before the first import.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { takenReason } from "../core/failure-reason.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import type { GbrainRunner } from "../core/gbrain.ts";

const SOURCE_ID = /^[A-Za-z0-9_-]+$/;

/** Ids in the answer of `gbrain sources list --json` (an array, or an object holding one). */
export function sourceIds(json: unknown): string[] {
  const list = Array.isArray(json) ? json : json && typeof json === "object" && "sources" in json && Array.isArray(json.sources) ? json.sources : [];
  return list.map((entry: unknown) => (entry && typeof entry === "object" && "id" in entry ? String(entry.id) : "")).filter(Boolean);
}

/**
 * Creates every named source gbrain does not know yet. Runs while the brain is free (inside the maintenance job).
 * Returns what was created, or an issue text when the list could not be read or a source could not be created; none
 * when the brain was taken, which the import says.
 */
export async function ensureSources(ctx: Ctx, gbrain: GbrainRunner, wanted: string[]): Promise<{ created: string[]; issue: string | null }> {
  const names = [...new Set(wanted)].filter((id) => SOURCE_ID.test(id));
  if (!names.length) return { created: [], issue: null };
  try {
    const listed = await gbrain.run(["sources", "list", "--json"], { timeoutMs: 120_000 });
    // A brain that is taken makes the import that follows fail with the reason: it is said once, there
    const isTaken = takenReason(`${listed.stderr}\n${listed.stdout}`) !== null;
    if (listed.exitCode !== 0) return { created: [], issue: isTaken ? null : m("sources.listFailed", { code: listed.exitCode }) };
    const known = new Set(sourceIds(listed.json));
    const created: string[] = [];
    for (const id of names.filter((name) => !known.has(name))) {
      // A source needs a folder of its own; the files stay where they are, gbrain only reads the pages the app imports.
      const dir = join(ctx.gbrainHome, ".gbrain", "sources-root", id);
      mkdirSync(dir, { recursive: true });
      const add = await gbrain.run(["sources", "add", id, "--path", dir, "--federated", "--force"], { timeoutMs: 120_000 });
      if (add.exitCode !== 0) return { created, issue: m("sources.createFailed", { id, code: add.exitCode }) };
      created.push(id);
    }
    return { created, issue: null };
  } catch (e) {
    return { created: [], issue: `sources: ${errorMessage(e)}` };
  }
}
