import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runSetup } from "../src/commands/setup.ts";
import { fakeGbrain, tempCtx } from "./engine-helpers.ts";

describe("setup names the AI settings it would replace", () => {
  test("an existing chat model of the brain is shown next to the new one, and nothing is written in the plan", async () => {
    const ctx = tempCtx();
    const brain = join(ctx.gbrainHome, ".gbrain");
    mkdirSync(join(brain, "brain.pglite"), { recursive: true });
    const brainConfigPath = join(brain, "config.json");
    const own = { engine: "pglite", chat_model: "anthropic:claude-own", expansion_model: "anthropic:claude-own", embedding_model: ctx.config.ai.embeddingModel, embedding_dimensions: ctx.config.ai.embeddingDimensions };
    writeFileSync(brainConfigPath, JSON.stringify(own));
    const run = await runSetup(ctx, {}, { gbrain: fakeGbrain(() => ({})), fetch: async () => new Response("", { status: 500 }) });
    const step = run.steps.find((candidate) => candidate.id === "ai-config")!;
    expect(step.kind).toBe("write");
    expect(step.detail).toContain("chat_model = openai:test-model (replaces anthropic:claude-own)");
    expect(JSON.parse(await Bun.file(brainConfigPath).text()).chat_model).toBe("anthropic:claude-own");
  });
});
