import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { setHarnessChoice } from "../src/harness/choices.ts";
import { markLegacyNoticeAnswered, readLegacyNotice, snapshotLegacyConnections } from "../src/harness/legacy-notice.ts";
import { writeReceipt, type Receipt } from "../src/harness/receipts.ts";

const receipt = (harness: string, root: string, dockVersion: string): Receipt => ({ schema: 1, harness, target: "default", root, dockVersion, writtenAt: "2026-12-01T00:00:00.000Z", backupDir: null, items: [{ kind: "official", item: "mcp_entry", argv: ["x"] }] });

describe("one-time notice about tools an older version connected", () => {
  test("lists every connection without a recorded choice whatever the version, once, and never on a new install", () => {
    const home = mkdtempSync(join(tmpdir(), "gbrain-dock-legacy-"));
    const ctx = makeCtx({ home, apply: true });
    // Connection without a choice, one the person decided on, one restamped by a later version (still no choice)
    writeReceipt(ctx.stateDir, receipt("claude", join(home, ".claude"), "0.13.0"));
    writeReceipt(ctx.stateDir, receipt("codex", join(home, ".codex"), "0.12.0"));
    writeReceipt(ctx.stateDir, receipt("omp", join(home, ".omp"), "0.14.0"));
    setHarnessChoice(ctx, { harness: "codex", root: join(home, ".codex") }, true);

    snapshotLegacyConnections(ctx);
    expect(readLegacyNotice(ctx).connections.map((entry) => entry.harness)).toEqual(["claude", "omp"]);

    // A later start does not list anything new, and an answer closes it for good
    writeReceipt(ctx.stateDir, receipt("pi", join(home, ".pi"), "0.13.0"));
    snapshotLegacyConnections(ctx);
    expect(readLegacyNotice(ctx).connections).toHaveLength(2);
    markLegacyNoticeAnswered(ctx);
    expect(readLegacyNotice(ctx).isPending).toBe(false);

    // New install: no receipts, nothing to tell
    const fresh = makeCtx({ home: mkdtempSync(join(tmpdir(), "gbrain-dock-legacy-")), apply: true });
    snapshotLegacyConnections(fresh);
    expect(readLegacyNotice(fresh).isPending).toBe(false);
  });
});
