import { expect, test } from "bun:test";
import { configCommand, validateConfigValue } from "../src/commands/config.ts";
import { DEFAULT_CONFIG } from "../src/core/config.ts";
import { tempCtx } from "./engine-helpers.ts";

const args = (set: string) => ({ command: "config", positionals: [], flags: { set } });

test("all settable DEFAULT_CONFIG entries pass validateConfigValue", () => {
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    if (key === "version" || key === "teamBrains" || key === "management") continue;
    expect(() => validateConfigValue([key], value)).not.toThrow();
  }
});

test.each([
  ["ingest.workers", 1, 0, "at least 1"],
  ["ingest.importTimeoutMinutes", 1, 0, "at least 1"],
  ["ingest.embedTimeoutMinutes", 1, -1, "at least 1"],
  ["ingest.stallMinutes", 1, 0, "at least 1"],
  ["summarize.timeoutSeconds", 1, -1, "at least 1"],
  ["summarize.maxTranscriptChars", 1, 0, "at least 1"],
  ["summarize.retentionDays", 0, -5, "at least 0"],
  ["recall.limit", 1, 0, "at least 1"],
  ["recall.timeoutMs", 1, -1, "at least 1"],
  ["recall.pauseSeconds", 0, -1, "at least 0"],
  ["recall.snippetChars", 1, 0, "at least 1"],
  ["recall.minPromptChars", 0, -1, "at least 0"],
  ["ai.embeddingDimensions", 1, 0, "at least 1"],
])("range check for %s accepts %d and rejects %d", async (key, valid, invalid, msg) => {
  const ctx = tempCtx();
  const okPlan = await configCommand(ctx, args(`${key}=${valid}`));
  expect(["plan", "up_to_date"]).toContain(okPlan.code);
  await expect(configCommand(ctx, args(`${key}=${invalid}`))).rejects.toThrow(msg);
});
