// EngineAdapter over the gbrain-dock engine API (ENGINE_ROUTES) via an EngineClient; autostart and the update token call core directly.
// Features the engine lacks throw UiUnavailableError instead of returning invented data.

import { isAutostartEnabled, setAutostart, type RegRunner } from "../core/autostart.ts";
import type { EngineStatus } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { redactText } from "../core/redact.ts";
import { deleteSecret, hasSecret, setSecret } from "../core/secrets.ts";
import type { DoctorReport } from "../commands/doctor.ts";
import type { SetupStep } from "../commands/setup.ts";
import type { UpdatePlan, UpdateResult } from "../core/update.ts";
import type { EngineClient } from "../serve/client.ts";
import { makeApiKeyAccess, type ApiKeyAccess } from "./engine-apikey.ts";
import { EngineCallError, makeEngineCalls, type EngineCalls } from "./engine-calls.ts";
import { harnessMethods } from "./engine-harness.ts";
import { gbrainUpdateMethods } from "./engine-gbrain-update.ts";
import { captureMethods, folderMethods } from "./engine-maintenance.ts";
import { flowMethods } from "./engine-onboarding.ts";
import { llmMethods, networkView, type LlmDeps } from "./engine-llm.ts";
import { mapDoctorChecks, mapSetupSteps, mapUpdatePlan } from "./engine-mappers.ts";
import {
  UiUnavailableError,
  type DoctorCheck,
  type EngineAdapter,
  type NetworkSettings,
  type OnboardingState,
  type SettingsView,
  type UiFeatures,
  type UpdateState,
} from "./types.ts";
import { m } from "../core/i18n.ts";

export { EngineCallError } from "./engine-calls.ts";
export { countAppliedSteps, mapHarnessStatus, pickPlan } from "./engine-harness.ts";
export { mapFolderEntries, mapSchedule, mapWorklogs, schedulePatch } from "./engine-maintenance.ts";
export { mapDoctorChecks, mapEngineStatus, mapSetupSteps, mapUpdatePlan, ollamaComponent, parseLogLine, portConflictAlert } from "./engine-mappers.ts";

export const ENGINE_FEATURES: UiFeatures = {
  mode: "engine",
  serverStartStop: false,
  ingest: true,
  summarySchedule: true,
  worklogs: true,
  updateChannel: false,
  dataDirEdit: false,
};

export interface EngineAdapterDeps {
  ctx: Ctx;
  client: EngineClient;
  /** reg.exe runner for autostart (tests pass a stub). */
  reg?: RegRunner;
  /** fetch and spawn for the LLM connection test (tests pass fakes). */
  llm?: LlmDeps;
}

/** Settings form network fields as a config.json patch (empty text clears a value). */
export function networkPatch(network: Partial<NetworkSettings>): Record<string, unknown> {
  const text = (value: string | null | undefined) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const out: Record<string, Record<string, unknown>> = {};
  const net: Record<string, unknown> = {};
  if (network.proxy !== undefined) net.proxy = text(network.proxy);
  if (network.noProxy !== undefined) net.noProxy = text(network.noProxy);
  if (network.npmRegistry !== undefined) net.npmRegistry = text(network.npmRegistry);
  if (typeof network.verifyTls === "boolean") net.verifyTls = network.verifyTls;
  if (Object.keys(net).length) out.network = net;
  if (network.caFile !== undefined) out.paths = { caFile: text(network.caFile) };
  const ollama: Record<string, unknown> = {};
  if (network.ollamaReleaseUrl !== undefined && text(network.ollamaReleaseUrl)) ollama.releaseUrl = text(network.ollamaReleaseUrl);
  if (network.ollamaUrl !== undefined && text(network.ollamaUrl)) ollama.url = text(network.ollamaUrl)!.replace(/\/+$/, "");
  if (typeof network.ollamaRemote === "boolean") ollama.remote = network.ollamaRemote;
  if (Object.keys(ollama).length) out.ollama = ollama;
  return out;
}

function serverMethods(calls: EngineCalls): Pick<EngineAdapter, "getFeatures" | "getStatus" | "controlServer"> {
  return {
    async getFeatures() {
      return { ...ENGINE_FEATURES };
    },

    getStatus: calls.getStatus,

    async controlServer(action) {
      if (action === "stop") throw new UiUnavailableError(m("engine-adapter.01"));
      await calls.call("POST", "/server/restart");
      return calls.getStatus();
    },
  };
}

function onboardingMethods(deps: EngineAdapterDeps, calls: EngineCalls, apiKey: ApiKeyAccess): Pick<EngineAdapter, "getOnboarding" | "saveApiKey" | "revealApiKey" | "runDoctor" | "runSetupInstall"> {
  const { ctx } = deps;
  let lastChecks: DoctorCheck[] | null = null;

  async function doctorChecks(): Promise<DoctorCheck[]> {
    lastChecks = mapDoctorChecks(await calls.call<DoctorReport>("GET", "/doctor"));
    return lastChecks;
  }

  async function onboarding(installSteps?: OnboardingState["installSteps"]): Promise<OnboardingState> {
    const checks = lastChecks ?? (await doctorChecks());
    const planned = await calls.callRaw<{ steps: SetupStep[] }>("POST", "/setup/plan", {});
    if (!planned.ok) throw new EngineCallError(planned.code, planned.error?.message ?? planned.code);
    const hasApiKey = hasSecret(ctx, "api-key");
    return {
      completed: planned.code === "up_to_date",
      hasApiKey,
      apiKeyMasked: hasApiKey ? await apiKey.masked() : null,
      checks,
      installSteps: installSteps ?? mapSetupSteps(planned.data?.steps ?? [], false),
      autoStart: await isAutostartEnabled(ctx, deps.reg),
    };
  }

  return {
    getOnboarding: () => onboarding(),

    async saveApiKey(apiKey) {
      const value = typeof apiKey === "string" ? apiKey.trim() : "";
      if (!value) throw new EngineCallError("bad_request", m("engine-adapter.02"));
      await calls.call("PUT", "/secrets/api-key", { value });
      if (lastChecks) lastChecks = lastChecks.map((check) => (check.id === "api-key" ? { id: check.id, label: check.label, ok: true, detail: m("watch.stored") } : check));
      return onboarding();
    },

    revealApiKey: () => apiKey.reveal(),

    async runDoctor() {
      await doctorChecks();
      return onboarding();
    },

    async runSetupInstall() {
      const response = await calls.callRaw<{ steps: SetupStep[] }>("POST", "/setup/apply", { installMissing: true });
      if (!response.ok) throw new EngineCallError(response.code, response.error?.message ?? response.code);
      lastChecks = null;
      return onboarding(mapSetupSteps(response.data?.steps ?? [], true));
    },
  };
}

function updateMethods(ctx: Ctx, calls: EngineCalls): Pick<EngineAdapter, "getUpdateState" | "checkUpdates" | "updateUpdateSettings" | "applyUpdate"> {
  let lastUpdate: UpdateState | null = null;

  async function updateState(): Promise<UpdateState> {
    const config = await calls.getConfig();
    if (lastUpdate) return { ...lastUpdate, auto: config.update.auto };
    const current = (await calls.call<EngineStatus>("GET", "/status")).version;
    return {
      currentVersion: current,
      latestVersion: "-",
      hasUpdate: false,
      auto: config.update.auto,
      channel: "stable",
      source: config.update.source,
      lastCheckedAt: null,
      status: "idle",
      progressPct: 0,
      releaseNotes: "",
    };
  }

  return {
    getUpdateState: updateState,

    async checkUpdates() {
      const config = await calls.getConfig();
      const checkedAt = ctx.now().toISOString();
      const response = await calls.callRaw<UpdatePlan>("GET", "/update");
      if (!response.ok) {
        if (response.code === "not_implemented") throw new UiUnavailableError(m("engine-adapter.03"));
        const base = await updateState();
        lastUpdate = { ...base, lastCheckedAt: checkedAt, status: "error", error: redactText(response.error?.message ?? response.code) };
        return lastUpdate;
      }
      lastUpdate = mapUpdatePlan(response.data as UpdatePlan, config.update.auto, checkedAt);
      return lastUpdate;
    },

    async updateUpdateSettings(patch) {
      if (patch.channel !== undefined) throw new UiUnavailableError(m("engine-adapter.04"));
      if (typeof patch.auto === "boolean") await calls.putConfig({ update: { auto: patch.auto } });
      return updateState();
    },

    async applyUpdate() {
      const response = await calls.callRaw<UpdateResult>("POST", "/update/apply");
      if (!response.ok) {
        if (response.code === "not_implemented") throw new UiUnavailableError(m("engine-adapter.03"));
        throw new EngineCallError(response.code, response.error?.message ?? response.code);
      }
      const result = response.data as UpdateResult;
      const config = await calls.getConfig();
      lastUpdate = {
        ...mapUpdatePlan(result, config.update.auto, ctx.now().toISOString()),
        hasUpdate: false,
        status: result.applied ? "idle" : "up_to_date",
        progressPct: result.applied ? 100 : 0,
        releaseNotes: result.applied ? `${m("engine-adapter.05")}${result.installedVersion ?? "-"}${response.next ? ` — ${response.next}` : ""}` : "",
      };
      return lastUpdate;
    },
  };
}

function settingsMethods(deps: EngineAdapterDeps, calls: EngineCalls, apiKey: ApiKeyAccess): Pick<EngineAdapter, "getSettings" | "saveSettings"> {
  const { ctx } = deps;

  async function settings(): Promise<SettingsView> {
    const config = await calls.getConfig();
    return {
      port: config.port,
      uiPort: config.uiPort,
      dataDir: ctx.stateDir,
      updateSource: config.update.source,
      hasUpdateToken: hasSecret(ctx, "update-token"),
      hasApiKey: hasSecret(ctx, "api-key"),
      apiKeyMasked: await apiKey.masked(),
      autoStart: await isAutostartEnabled(ctx, deps.reg),
      language: config.language,
      network: networkView(config),
      platform: process.platform,
    };
  }

  return {
    getSettings: settings,

    async saveSettings(patch) {
      if (typeof patch.dataDir === "string" && patch.dataDir.trim() && patch.dataDir.trim() !== ctx.stateDir) throw new UiUnavailableError(m("engine-adapter.06"));
      const configPatch: Record<string, unknown> = {};
      if (patch.port !== undefined) configPatch.port = patch.port;
      if (patch.uiPort !== undefined) configPatch.uiPort = patch.uiPort;
      if (patch.language !== undefined) configPatch.language = patch.language;
      if (patch.updateSource !== undefined) configPatch.update = { source: patch.updateSource ? patch.updateSource.trim() : null };
      if (patch.network) Object.assign(configPatch, networkPatch(patch.network));
      if (Object.keys(configPatch).length) await calls.putConfig(configPatch);
      if (typeof patch.updateToken === "string" && patch.updateToken.trim()) await setSecret(ctx, "update-token", patch.updateToken.trim());
      else if (patch.updateToken === null) deleteSecret(ctx, "update-token");
      if (typeof patch.autoStart === "boolean") {
        await setAutostart(ctx, patch.autoStart, deps.reg);
      }
      return settings();
    },
  };
}

export function createEngineAdapter(deps: EngineAdapterDeps): EngineAdapter {
  const calls = makeEngineCalls(deps.ctx, deps.client);
  const apiKey = makeApiKeyAccess(deps.ctx);
  return {
    ...serverMethods(calls),
    ...onboardingMethods(deps, calls, apiKey),
    ...flowMethods(calls),
    ...harnessMethods(calls),
    ...folderMethods(calls),
    ...captureMethods(calls),
    ...updateMethods(deps.ctx, calls),
    ...gbrainUpdateMethods(calls),
    ...settingsMethods(deps, calls, apiKey),
    ...llmMethods(deps.ctx, calls, apiKey, deps.llm),
  };
}
