import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ctx } from "../src/core/context.ts";
import type { MaintenanceRun, MaintenanceStatus } from "../src/core/contract.ts";
import { loadConfig } from "../src/core/config.ts";
import { buildProgress } from "../src/maintenance/progress.ts";
import { WORKLOG_FAILURE_PREFIX } from "../src/maintenance/worklog.ts";
import { AutoUpdater } from "../src/serve/auto-update.ts";

test("update.check=false stops the automatic release check before any request", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "dock-offline-"));
  try {
    let asked = 0;
    const check = async (enabled: boolean) => {
      writeFileSync(join(stateDir, "config.json"), JSON.stringify({ update: { check: enabled } }));
      const ctx = { stateDir, config: loadConfig(stateDir) } as unknown as Ctx;
      const updater = new AutoUpdater({
        ctx,
        plan: async () => {
          asked++;
          throw new Error("unreachable");
        },
        queue: { snapshot: () => ({}) as never },
        selfUpdate: {} as never,
        gate: () => ({ ok: true, via: "quiet" }),
        log: () => {},
      });
      await updater.check();
    };
    await check(false);
    expect(asked).toBe(0);
    await check(true);
    expect(asked).toBe(1);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a readable failure reason keeps its issue marked as a summary issue", () => {
  const issue = `${WORKLOG_FAILURE_PREFIX()}Session: timed out`;
  const run = {
    trigger: "manual", startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:01:00Z", steps: [], issues: ["import: x", issue], summaryIssues: [issue],
    summarize: { total: 1, done: 1, summarized: 0, unchanged: 0, failed: 1, failures: [{ sessionId: "s", title: "Session", reason: "timed out" }] },
  } as unknown as MaintenanceRun;
  const status = { running: null, last: run, summarize: { enabled: true, retentionDays: 0 } } as unknown as MaintenanceStatus;
  const result = buildProgress(status).run!;
  expect(result.summaryIssues).toHaveLength(1);
  expect(result.issues).toContain(result.summaryIssues![0]);
});
