// After a brain folder is restored or copied back to its recorded place (backup restore, gbrain update rollback,
// moving an existing brain into gbrain-dock), gbrain refuses writes with recovery_required "physical_root_directory_changed":
// the source checkouts are new directories at the same path. gbrain's own fix is the relocated-root self-transfer,
// run per source with the server stopped: writer status → transfer prepare → writer status → transfer accept.
// Ownership markers are never removed.

import type { GbrainRunner } from "./gbrain.ts";

export interface RebindResult {
  source: string;
  outcome: "rebound" | "in_place" | "failed";
  detail: string;
}

const RELOCATED = ["--self-transfer", "--confirm-relocated-root"];

function tail(run: { stdout: string; stderr: string }): string {
  return (run.stderr.trim() || run.stdout.trim()).split(/\r?\n/).slice(-2).join(" | ");
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export async function listSourceIds(gbrain: GbrainRunner): Promise<string[]> {
  const run = await gbrain.run(["sources", "list", "--json"], { timeoutMs: 300_000 });
  if (run.exitCode !== 0) throw new Error(`gbrain sources list exited ${run.exitCode}: ${tail(run)}`);
  const sources = record(run.json).sources;
  return Array.isArray(sources) ? sources.map((s) => record(s)).filter((s) => s.archived !== true && typeof s.id === "string").map((s) => s.id as string) : [];
}

async function writerStatus(gbrain: GbrainRunner, source: string): Promise<{ adminState: string; root: string | null }> {
  const run = await gbrain.run(["sources", "writer", "status", source, "--json"], { timeoutMs: 120_000 });
  const json = record(run.json);
  if (run.exitCode !== 0 || typeof json.admin_state !== "string") throw new Error(`gbrain sources writer status ${source} exited ${run.exitCode}: ${tail(run)}`);
  const binding = Array.isArray(json.bindings) ? record(json.bindings.find((b) => record(b).source_id === source) ?? json.bindings[0]) : {};
  return { adminState: json.admin_state, root: typeof binding.local_path === "string" ? binding.local_path : null };
}

/** Re-stamps one source when gbrain reports its checkout as relocated; "in_place" when nothing needs doing. */
export async function rebindSource(gbrain: GbrainRunner, source: string): Promise<RebindResult> {
  try {
    const prepare = ["sources", "writer", "transfer", "prepare", source, ...RELOCATED];
    const dry = await gbrain.run([...prepare, "--dry-run"], { timeoutMs: 300_000 });
    if (dry.exitCode !== 0) return { source, outcome: "failed", detail: `prepare --dry-run exited ${dry.exitCode}: ${tail(dry)}` };
    if (record(dry.json).relocated !== true) return { source, outcome: "in_place", detail: "checkout is the stamped directory" };
    const before = await writerStatus(gbrain, source);
    const prep = await gbrain.run([...prepare, "--admin-intent", "writer_transfer_prepare", "--expected-state", before.adminState, "--json"], { timeoutMs: 300_000 });
    const prepJson = record(prep.json);
    const epoch = prepJson.owner_epoch;
    const digest = record(prepJson.manifest).digest ?? prepJson.manifest;
    if (prep.exitCode !== 0 || typeof epoch !== "string" || typeof digest !== "string") return { source, outcome: "failed", detail: `transfer prepare exited ${prep.exitCode}: ${tail(prep)}` };
    const after = await writerStatus(gbrain, source);
    if (!after.root) return { source, outcome: "failed", detail: "writer status shows no binding root" };
    const accept = await gbrain.run(
      ["sources", "writer", "transfer", "accept", source, "--path", after.root, "--expected-epoch", epoch, "--manifest", digest, ...RELOCATED, "--admin-intent", "writer_transfer_accept", "--expected-state", after.adminState, "--json"],
      { timeoutMs: 300_000 },
    );
    if (accept.exitCode !== 0 || record(accept.json).transferred !== true) return { source, outcome: "failed", detail: `transfer accept exited ${accept.exitCode}: ${tail(accept)}` };
    return { source, outcome: "rebound", detail: `re-stamped ${after.root}` };
  } catch (e) {
    // One source's failure is reported; the others are still tried.
    return { source, outcome: "failed", detail: e instanceof Error ? e.message : String(e) };
  }
}

/** The folder the writer of a source is bound to; null for a source no writer holds. */
export async function sourceFolderOf(gbrain: GbrainRunner, source: string): Promise<string | null> {
  return (await writerStatus(gbrain, source)).root;
}

/** Points one source of a copied brain at its folder in the copy. The old folder is not written. */
export async function transferSource(gbrain: GbrainRunner, source: string, folder: string): Promise<void> {
  const step = async (args: string[]) => {
    const run = await gbrain.run(args, { timeoutMs: 300_000 });
    if (run.exitCode !== 0) throw new Error(`${source}: gbrain ${args.slice(0, 4).join(" ")} exited ${run.exitCode}: ${tail(run)}`);
    return record(run.json);
  };
  const before = await writerStatus(gbrain, source);
  if (before.root) {
    const prepared = await step(["sources", "writer", "transfer", "prepare", source, "--admin-intent", "writer_transfer_prepare", "--expected-state", before.adminState, "--json"]);
    const epoch = prepared.owner_epoch;
    const digest = record(prepared.manifest).digest ?? prepared.manifest;
    if (typeof epoch !== "string" || typeof digest !== "string") throw new Error(`${source}: transfer prepare gave no epoch and manifest`);
    const after = await writerStatus(gbrain, source);
    await step(["sources", "writer", "transfer", "accept", source, "--path", folder, "--expected-epoch", epoch, "--manifest", digest, "--admin-intent", "writer_transfer_accept", "--expected-state", after.adminState, "--json"]);
  }
  // The listed path is kept apart from the writer's binding, and backups and the move to PostgreSQL read it
  await step(["sources", "set-path", source, folder]);
}

/** Every source of the brain; the server must be stopped (the CLI opens the brain directly). */
export async function rebindRelocatedSources(gbrain: GbrainRunner): Promise<RebindResult[]> {
  const results: RebindResult[] = [];
  for (const source of await listSourceIds(gbrain)) results.push(await rebindSource(gbrain, source));
  return results;
}

export function describeRebind(results: RebindResult[]): string {
  const rebound = results.filter((r) => r.outcome === "rebound").map((r) => r.source);
  const failed = results.filter((r) => r.outcome === "failed").map((r) => `${r.source} (${r.detail})`);
  return [rebound.length ? `re-stamped ${rebound.join(", ")}` : "all sources in place", failed.length ? `failed: ${failed.join("; ")}` : ""].filter(Boolean).join("; ");
}
