// First-run step "embedding": the person picks how search understands meaning (this PC, a company Ollama, or words only).
// The screen shows the recommendation of this PC; applying only saves the choice, the brain is made after it.

import { inspectBrain } from "../core/brain.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { planEmbeddingTransition, recommendedEmbeddingChoice, saveEmbeddingChoice, type EmbeddingChoice } from "./embedding-choice.ts";
import type { SetupEnv, SetupStep } from "./registry.ts";

const stepResult = (isOk: boolean, key: string, vars?: Record<string, unknown>) => ({ ok: isOk, detail: m(key, vars) });

/** Brain exists: its embedding model is changed in Settings, not here. */
const embeddingState = async (env: SetupEnv) => {
  const hasBrain = inspectBrain(env.ctx).initialized;
  return stepResult(hasBrain, hasBrain ? "setup.detail.embeddingInSettings" : "setup.detail.embeddingNotChosen");
};

export const embeddingStep: SetupStep = {
  id: "embedding",
  copy: { title: "setup.step.embedding.title", body: "setup.step.embedding.body" },
  asset: "setup/embedding",
  ask: [
    // Without an answer the step takes what this PC recommends
    { name: "source", kind: "text", copy: "setup.field.embeddingSource", optional: true },
    { name: "modelId", kind: "text", copy: "setup.field.embeddingModel", optional: true },
    { name: "ollamaUrl", kind: "text", copy: "setup.field.ollamaUrl", optional: true },
  ],
  detect: embeddingState,
  async apply(env, answers) {
    const given = answers.source?.trim() && answers.modelId?.trim();
    const choice: EmbeddingChoice = given ? ({ source: answers.source!.trim(), modelId: answers.modelId!.trim(), ollamaUrl: answers.ollamaUrl?.trim() } as EmbeddingChoice) : await recommendedEmbeddingChoice(env.ctx);
    // A brain that exists needs the work of Settings (re-embedding), which the guide does not run
    if (planEmbeddingTransition(env.ctx, choice).transition !== "none") throw new DockError("bad_request", m("embedding.error.useSettings"));
    saveEmbeddingChoice(env.ctx, choice);
    return stepResult(true, "setup.detail.embeddingChosen");
  },
  async verify(env) {
    return stepResult(true, "setup.detail.embeddingChosen");
  },
};
