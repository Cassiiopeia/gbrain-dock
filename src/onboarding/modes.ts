// The three ways of using the app and their steps. Each step wraps what already does the work (install steps, setup,
// harness connections, team brains).

import { listBrains, setBrainTools } from "../brains/brains.ts";
import { acceptInvite } from "../brains/invite.ts";
import { syncTeamTools } from "../brains/tools.ts";
import { harnessCommand } from "../commands/harness.ts";
import { runSetup } from "../commands/setup.ts";
import { m } from "../core/i18n.ts";
import { hasSecret } from "../core/secrets.ts";
import { listReceipts } from "../harness/receipts.ts";
import { detectTools } from "./detect.ts";
import { embeddingStep } from "./embedding-step.ts";
import { SetupRegistry, type SetupEnv, type SetupStep } from "./registry.ts";
import { isLocalStoreReady } from "./set-up-state.ts";
import { bunStep } from "./steps/bun.ts";
import { gbrainInstallStep } from "./steps/gbrain-install.ts";
import { modelStep } from "./steps/model.ts";
import { ollamaStep } from "./steps/ollama.ts";
import type { OnboardingStep, StepResult } from "./types.ts";

const copy = (id: string) => ({ title: `setup.${id}.title`, body: `setup.${id}.body` });
const result = (ok: boolean, key: string, vars?: Record<string, unknown>): StepResult => ({ ok, detail: m(key, vars) });

/** A step made of install steps run in order, each only when its own check says it is missing. */
function installStep(id: string, parts: OnboardingStep[], optional = false): SetupStep {
  const check = async (env: SetupEnv): Promise<StepResult> => {
    for (const part of parts) {
      const state = await part.check(env.ctx);
      if (!state.ok) return state;
    }
    return result(true, "setup.detail.installed");
  };
  return {
    id,
    copy: copy(`step.${id}`),
    asset: `setup/${id}`,
    optional,
    ask: [],
    detect: check,
    verify: check,
    async apply(env) {
      for (const part of parts) {
        if ((await part.check(env.ctx)).ok) continue;
        const installed = await part.install(env.ctx, { onProgress: env.report });
        if (!installed.ok) return installed;
      }
      return result(true, "setup.detail.installed");
    },
  };
}

const storeState = async (env: SetupEnv) => {
  const ready = isLocalStoreReady(env.ctx) && hasSecret(env.ctx, "mcp-token");
  return result(ready, ready ? "setup.detail.storeReady" : "setup.detail.storeMissing");
};

const storeStep: SetupStep = {
  id: "store",
  copy: copy("step.store"),
  asset: "setup/store",
  ask: [{ name: "apiKey", kind: "secret", copy: "setup.field.apiKey", optional: true }],
  detect: storeState,
  verify: storeState,
  async apply(env, answers) {
    const request = answers.apiKey ? { apiKey: answers.apiKey.trim() } : {};
    const run = await runSetup(env.ctx, request, { fetch: env.fetch, exclusive: env.exclusive, gbrain: env.gbrain });
    const failed = run.steps.find((step) => step.outcome === "failed");
    return failed ? { ok: false, detail: failed.error ?? failed.id } : result(true, "setup.detail.storeReady");
  },
};

const toolsState = async (env: SetupEnv) => {
  const connected = (await detectTools(env.ctx)).filter((tool) => tool.connected);
  return result(connected.length > 0, connected.length ? "setup.detail.toolsConnected" : "setup.detail.noTool", { tools: connected.map((tool) => tool.label).join(", ") });
};

const toolsStep: SetupStep = {
  id: "ai-tools",
  copy: copy("step.aiTools"),
  asset: "setup/ai-tools",
  optional: true,
  ask: [],
  detect: toolsState,
  verify: toolsState,
  async apply(env) {
    const applied = await harnessCommand(env.ctx, { action: "apply" });
    return applied.ok ? { ok: true, detail: applied.code } : { ok: false, detail: applied.error?.message ?? applied.code };
  },
};

const joinedState = async (env: SetupEnv) => {
  const joined = listBrains(env.ctx).filter((brain) => brain.hasKey);
  return result(joined.length > 0, joined.length ? "setup.detail.joined" : "setup.detail.notJoined", { names: joined.map((brain) => brain.name).join(", ") });
};

const inviteStep: SetupStep = {
  id: "invite",
  copy: copy("step.invite"),
  asset: "setup/invite",
  ask: [
    { name: "invite", kind: "file", copy: "setup.field.invite" },
    { name: "device", kind: "text", copy: "setup.field.device", optional: true },
  ],
  detect: joinedState,
  verify: joinedState,
  async apply(env, answers) {
    const brain = await acceptInvite(env.ctx, answers.invite, { device: answers.device, fetch: env.fetch });
    return result(true, "setup.detail.joined", { names: brain.name });
  },
};

const teamToolsState = async (env: SetupEnv) => {
  const offered = listReceipts(env.ctx.stateDir).some((receipt) => receipt.items.some((item) => item.item.startsWith("team_brain:")));
  return result(offered, offered ? "setup.detail.teamToolsReady" : "setup.detail.teamToolsNone");
};

const teamToolsStep: SetupStep = {
  id: "team-ai-tools",
  copy: copy("step.teamTools"),
  asset: "setup/ai-tools",
  optional: true,
  ask: [],
  detect: teamToolsState,
  verify: teamToolsState,
  async apply(env) {
    for (const brain of listBrains(env.ctx)) if (brain.enabled) setBrainTools(env.ctx, brain.id, true);
    await syncTeamTools(env.ctx, { isOffering: true });
    return result(true, "setup.detail.teamToolsReady");
  },
};

/** A new way of using the app, or a new step of one, is one call here. */
export function buildSetupRegistry(): SetupRegistry {
  const registry = new SetupRegistry();
  registry.addMode({ id: "solo", copy: copy("mode.solo"), asset: "setup/mode-solo", available: true }, [
    installStep("programs", [bunStep, gbrainInstallStep]),
    embeddingStep,
    storeStep,
    installStep("search", [ollamaStep, modelStep], true),
    toolsStep,
  ]);
  registry.addMode({ id: "join-team", copy: copy("mode.joinTeam"), asset: "setup/mode-join-team", available: true }, [inviteStep, teamToolsStep]);
  // Placeholder: making this PC the team store has no installer yet.
  registry.addMode({ id: "host-team", copy: copy("mode.hostTeam"), asset: "setup/mode-host-team", available: false });
  return registry;
}
