import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describeRebind, rebindRelocatedSources } from "../src/core/brain-rebind.ts";
import { planBrainRestore, restoreBrain } from "../src/core/brain-restore.ts";
import { fakeGbrain, tempCtx } from "./engine-helpers.ts";

const ROOT = (id: string) => `C:\\Users\\X\\.gbrain\\sources-root\\${id}`;

/** gbrain answering like 0.60.794: "common" is a relocated checkout, "default" is in place. */
function gbrainWithRelocated(relocated: Set<string>) {
  let adminState = 0;
  return fakeGbrain((args) => {
    const [a, b, c, d, source] = args;
    if (a === "sources" && b === "list") return { exitCode: 0, json: { sources: [{ id: "default" }, { id: "common" }, { id: "old", archived: true }] } };
    if (a === "sources" && b === "writer" && c === "status") return { exitCode: 0, json: { admin_state: `state-${++adminState}`, bindings: [{ source_id: d, local_path: ROOT(d!) }] } };
    if (c === "transfer" && d === "prepare" && args.includes("--dry-run")) return { exitCode: 0, json: { relocated: relocated.has(source!) } };
    if (c === "transfer" && d === "prepare") return { exitCode: 0, json: { prepared: true, owner_epoch: "1", manifest: { digest: "abc" } } };
    if (c === "transfer" && d === "accept") return { exitCode: 0, json: { transferred: true } };
    if (a === "auth") return { exitCode: 0, stdout: "Token created\ngbrain_newtoken_0123456789abcdef\n" };
    return { exitCode: 1, stderr: `unexpected ${args.join(" ")}` };
  });
}

describe("rebindRelocatedSources", () => {
  test("only relocated sources are re-stamped, through prepare and accept with fresh admin states", async () => {
    const gbrain = gbrainWithRelocated(new Set(["common"]));
    const results = await rebindRelocatedSources(gbrain);
    expect(results.map((r) => `${r.source}:${r.outcome}`)).toEqual(["default:in_place", "common:rebound"]);
    const prepare = gbrain.calls.find((c) => c[3] === "prepare" && !c.includes("--dry-run"))!;
    expect(prepare).toEqual(["sources", "writer", "transfer", "prepare", "common", "--self-transfer", "--confirm-relocated-root", "--admin-intent", "writer_transfer_prepare", "--expected-state", "state-1", "--json"]);
    const accept = gbrain.calls.find((c) => c[3] === "accept")!;
    expect(accept).toEqual(["sources", "writer", "transfer", "accept", "common", "--path", ROOT("common"), "--expected-epoch", "1", "--manifest", "abc", "--self-transfer", "--confirm-relocated-root", "--admin-intent", "writer_transfer_accept", "--expected-state", "state-2", "--json"]);
    expect(describeRebind(results)).toBe("re-stamped common");
    // Never anything that removes ownership markers.
    expect(gbrain.calls.flat().some((arg) => /remove|delete|unlink/i.test(arg))).toBe(false);
  });

  test("a failing source is reported and the others still run", async () => {
    const gbrain = gbrainWithRelocated(new Set(["default", "common"]));
    const original = gbrain.run.bind(gbrain);
    gbrain.run = async (args, opts) => (args[3] === "accept" && args[4] === "default" ? { exitCode: 2, stdout: "", stderr: "stale admin state", json: null } : original(args, opts));
    const results = await rebindRelocatedSources(gbrain);
    expect(results.map((r) => r.outcome)).toEqual(["failed", "rebound"]);
    expect(describeRebind(results)).toContain("failed: default");
  });
});

describe("brain restore", () => {
  function brainFolder(dir: string, databasePath: string) {
    mkdirSync(join(dir, "brain.pglite"), { recursive: true });
    writeFileSync(join(dir, "brain.pglite", "data"), "old brain");
    mkdirSync(join(dir, ".locks"), { recursive: true });
    writeFileSync(join(dir, "config.json"), JSON.stringify({ engine: "pglite", database_path: databasePath }, null, 2));
  }

  test("sets the current brain aside, copies the folder in, fixes database_path, re-stamps and issues a token", async () => {
    const ctx = tempCtx({ apply: true });
    brainFolder(join(ctx.home, ".gbrain"), join(ctx.home, ".gbrain", "brain.pglite"));
    writeFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "fresh brain");
    const from = join(ctx.home, "kept", ".gbrain");
    brainFolder(from, "D:\\elsewhere\\.gbrain\\brain.pglite");
    const plan = planBrainRestore(ctx, from);
    expect(plan.setAside).toContain(".gbrain.gbrain-dock-replaced-");
    let issued = 0;
    const steps = await restoreBrain(ctx, plan, gbrainWithRelocated(new Set(["default"])), async () => void issued++);
    expect(readFileSync(join(ctx.home, ".gbrain", "brain.pglite", "data"), "utf8")).toBe("old brain");
    expect(readFileSync(join(plan.setAside!, "brain.pglite", "data"), "utf8")).toBe("fresh brain");
    expect(existsSync(join(from, "brain.pglite", "data"))).toBe(true);
    expect(existsSync(join(ctx.home, ".gbrain", ".locks"))).toBe(false);
    expect(JSON.parse(readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8")).database_path).toBe(join(ctx.home, ".gbrain", "brain.pglite"));
    expect(steps.join("\n")).toContain("re-stamped default");
    expect(issued).toBe(1);
  });

  test("refuses a folder that is not a brain, or the brain already in use", () => {
    const ctx = tempCtx();
    mkdirSync(join(ctx.home, "empty"), { recursive: true });
    expect(() => planBrainRestore(ctx, join(ctx.home, "empty"))).toThrow("not a gbrain brain folder");
    brainFolder(join(ctx.home, ".gbrain"), "x");
    expect(() => planBrainRestore(ctx, join(ctx.home, ".gbrain"))).toThrow("already the brain");
  });
});
