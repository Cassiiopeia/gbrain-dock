// Mock first-run guide for the UI preview. The modes and steps are the real registered ones; running a step only changes
// memory, so every step that is applied reports done and the guide can be walked to the end. The store step's key is
// optional, as in the real step: a key with "fail" in it fails it. An invite key with "revoked" in it is refused.

import { parseInvite } from "../../brains/invite.ts";
import { DockError } from "../../core/contract.ts";
import { m } from "../../core/i18n.ts";
import { buildEmbeddingChoiceView, type EmbeddingChangeState, type EmbeddingChoice } from "../../onboarding/embedding-choice.ts";
import { findEmbeddingModel } from "../../onboarding/embedding-rules.ts";
import { buildSetupRegistry } from "../../onboarding/modes.ts";
import type { EngineAdapter } from "../types.ts";
import type { BrainViewMethods } from "../types-brains.ts";
import type { SetupViewMethods, StepRun } from "../types-setup.ts";
import { mockBrainMethods } from "./brains.ts";

const TOOLS = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "omp", label: "OMP" },
  { id: "pi", label: "pi" },
] as const;

// A PC like the one the docs images show: Apple silicon with 18 GB, no NVIDIA card
const MOCK_HARDWARE = { operatingSystem: "darwin", cpuArchitecture: "arm64", isAppleSilicon: true, memoryGigabytes: 18, freeDiskGigabytes: 120, nvidiaVideoMemoryGigabytes: null, nvidiaGpuName: null } as const;
const MOCK_RE_EMBED_TOTAL_CHUNKS = 480;
const MOCK_RE_EMBED_STEP_CHUNKS = 120;

const run = (status: StepRun["status"], key: string, vars?: Record<string, unknown>): StepRun => ({ status, detail: m(key, vars) });

export function mockSetupAndBrains(firstRun: boolean, listHarnesses: EngineAdapter["listHarnesses"]): BrainViewMethods & SetupViewMethods {
  const brains = mockBrainMethods({ empty: firstRun });
  const registry = buildSetupRegistry();
  const done = new Set<string>(firstRun ? [] : ["programs", "store"]);
  let chosen: EmbeddingChoice = { source: "local-ollama", modelId: "embeddinggemma" };
  let change: EmbeddingChangeState = { phase: "idle", transition: "none", modelId: null, message: null, error: null, progress: null };

  return {
    ...brains,
    async listBrains() {
      const { brains: stores } = await brains.listBrains();
      return { brains: stores, isJoinOnly: stores.length > 0 && !done.has("store") };
    },
    async getSetupDetection() {
      const teamStores = (await brains.listBrains()).brains.map((brain) => ({ id: brain.id, name: brain.name, enabled: brain.enabled, hasKey: brain.hasKey, managed: brain.hasAdminKey }));
      const targets = await listHarnesses();
      return {
        setUp: done.has("store") || teamStores.length > 0,
        gbrain: { installed: done.has("programs"), version: done.has("programs") ? "mock" : null },
        localStore: { initialized: done.has("store"), detail: "" },
        teamStores,
        tools: TOOLS.map((tool) => {
          const own = targets.filter((item) => item.target.harness === tool.id);
          return { ...tool, installed: own.length > 0, connected: own.some((item) => item.connection !== "not_connected") };
        }),
      };
    },
    getSetupModes: async () => ({ modes: registry.view() }),
    async getEmbeddingChoice() {
      const input = { hardware: { ...MOCK_HARDWARE }, isTeamMember: false, companyOllamaUrl: null, isTeamServer: false, brainGigabytes: null, writingToolCount: null };
      const view = buildEmbeddingChoiceView(input, { source: chosen.source, modelId: chosen.modelId, ollamaUrl: chosen.ollamaUrl ?? "" }, done.has("store"));
      // Each look at a running change moves it on, so the preview shows the progress and the end
      if (change.phase === "embedding" && change.progress) {
        const handled = Math.min(MOCK_RE_EMBED_TOTAL_CHUNKS, change.progress.done + MOCK_RE_EMBED_STEP_CHUNKS);
        change = handled >= MOCK_RE_EMBED_TOTAL_CHUNKS ? { ...change, phase: "done", message: m("embedding.change.moved", { model: change.modelId }), progress: { done: handled, total: MOCK_RE_EMBED_TOTAL_CHUNKS } } : { ...change, progress: { done: handled, total: MOCK_RE_EMBED_TOTAL_CHUNKS } };
      }
      return { ...view, change };
    },
    async setEmbeddingChoice(choice) {
      if (!findEmbeddingModel(choice.modelId)) throw new DockError("bad_request", m("embedding.error.model", { model: choice.modelId }));
      const before = chosen;
      const isModelChange = done.has("store") && (choice.source !== before.source || choice.modelId !== before.modelId);
      chosen = choice;
      const transition = !isModelChange ? "none" : choice.source === "none" ? "disable" : before.source === "none" ? "enable" : "change-model";
      change = isModelChange && choice.source !== "none"
        ? { phase: "embedding", transition, modelId: choice.modelId, message: null, error: null, progress: { done: 0, total: MOCK_RE_EMBED_TOTAL_CHUNKS } }
        : { phase: "idle", transition, modelId: choice.modelId, message: null, error: null, progress: null };
      return { plan: { transition, modelId: choice.modelId, dimensions: findEmbeddingModel(choice.modelId)?.dimensions ?? 0 }, change };
    },
    async runSetupStep({ mode, step, answers = {} }) {
      const known = registry.step(mode, step);
      const missing = known.ask.filter((field) => !field.optional && !answers[field.name]?.trim()).map((field) => field.name);
      if (missing.length) return { ...run("needs_input", "setup.detail.notJoined"), missing };
      if (step === "invite") {
        const invite = parseInvite(answers.invite);
        if (invite.key.includes("revoked")) throw new DockError("invite_refused", m("invite.refused"));
        if ((await brains.listBrains()).brains.some((brain) => brain.url === invite.url)) throw new DockError("bad_request", m("brains.already"));
        await brains.connectBrain({ name: invite.name, url: invite.url, key: invite.key, device: answers.device });
        return run("done", "setup.detail.joined", { names: invite.name });
      }
      if (step === "store") {
        if (answers.apiKey?.includes("fail")) return run("failed", "setup.detail.storeMissing");
        const again = done.has(step) && !answers.apiKey;
        done.add(step);
        return run(again ? "already" : "done", "setup.detail.storeReady");
      }
      if (step === "team-ai-tools") {
        for (const brain of (await brains.listBrains()).brains) if (brain.enabled) await brains.setBrainTools({ id: brain.id, tools: true });
        return run("done", "setup.detail.teamToolsReady");
      }
      const again = done.has(step);
      done.add(step);
      return run(again ? "already" : "done", "setup.detail.installed");
    },
  };
}
