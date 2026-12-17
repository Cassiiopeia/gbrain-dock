import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MaintenanceRun, MaintenanceStatus } from "../src/core/contract.ts";
import type { Ctx } from "../src/core/context.ts";
import { readLastRun, writeLastRun } from "../src/maintenance/last-runs.ts";
import { buildProgress } from "../src/maintenance/progress.ts";

const stateDir = mkdtempSync(join(tmpdir(), "gd-last-runs-"));
const ctx = { stateDir } as Ctx;
afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

const run = (planned: MaintenanceRun["planned"], startedAt: string): MaintenanceRun => ({ trigger: "manual", startedAt, finishedAt: startedAt, planned, steps: [], issues: [] }) as unknown as MaintenanceRun;

test("an import keeps the summary run for the sessions screen", () => {
  const summary = run(["summarize"], "2026-12-16T00:00:00.000Z");
  const index = run(["import", "embed"], "2026-12-17T00:00:00.000Z");
  writeLastRun(ctx, summary);
  writeLastRun(ctx, index);
  expect(readLastRun(ctx)?.startedAt).toBe(index.startedAt);
  expect(readLastRun(ctx, "summary")?.startedAt).toBe(summary.startedAt);

  const status = { running: null, last: index, kept: { index, summary }, summarize: { enabled: true, retentionDays: 30 } } as unknown as MaintenanceStatus;
  const progress = buildProgress(status);
  expect(progress.kept?.summary?.run?.startedAt).toBe(summary.startedAt);
  expect(progress.kept?.index).toBeUndefined();
});
