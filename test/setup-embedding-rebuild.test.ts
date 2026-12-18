// A brain built with another embedding model leaves one step for a person (the re-embed migration): setup must not call that done.

import { describe, expect, test } from "bun:test";
import { setupResult, type SetupRun, type SetupStep } from "../src/commands/setup.ts";

const EMBEDDING_COMMAND = "gbrain migrate embeddings --to ollama:embeddinggemma --dry-run";
const embeddingStep: SetupStep = { id: "embedding-model", label: "embedding model of the brain", kind: "manual", detail: "the brain was initialized with another embedding model", command: EMBEDDING_COMMAND };
const doneStep: SetupStep = { id: "ai-config", label: "gbrain AI settings", kind: "none", detail: "already set" };

const run = (steps: SetupStep[], overrides: Partial<SetupRun> = {}): SetupRun => ({ steps, pending: false, failed: false, ...overrides });

describe("setup result when the brain needs an embedding rebuild", () => {
  test("the plan and the apply answer needs_embedding_rebuild with the migration command", () => {
    const planned = setupResult(run([doneStep, embeddingStep]), false);
    expect(planned.code).toBe("needs_embedding_rebuild");
    expect(planned.next).toBe(EMBEDDING_COMMAND);

    const applied = setupResult(run([doneStep, { ...embeddingStep, outcome: "manual" }]), true);
    expect(applied.code).toBe("needs_embedding_rebuild");
    expect(applied.apply).toBe(true);
    expect(applied.next).toBe(EMBEDDING_COMMAND);
  });

  test("without the mismatch the codes are the ones they were", () => {
    expect(setupResult(run([doneStep]), false).code).toBe("up_to_date");
    expect(setupResult(run([doneStep]), true).code).toBe("applied");
    expect(setupResult(run([{ ...doneStep, kind: "write" }], { pending: true }), false).code).toBe("plan");
  });

  test("a plan that still has changes to apply stays a plan, and a failed step stays partial", () => {
    expect(setupResult(run([embeddingStep, { ...doneStep, kind: "write" }], { pending: true }), false).code).toBe("plan");
    expect(setupResult(run([embeddingStep, { ...doneStep, kind: "write", outcome: "failed" }], { failed: true }), true).code).toBe("partial");
  });
});
