// EngineAdapter over the gbrain-dock engine API (ENGINE_ROUTES) via an EngineClient.
// Features the engine lacks throw UiUnavailableError instead of returning invented data.

import type { AppConfig } from "../core/config.ts";
import type { CustomSetupView } from "./types-settings.ts";
import { recommendedMethods } from "./engine-recommended.ts";
import { existsSync } from "node:fs";
import type { EngineStatus } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { hostPlatform } from "../core/platform.ts";
import { redactText } from "../core/redact.ts";
import { deleteSecret, hasSecret, setSecret } from "../core/secrets.ts";
import type { DoctorReport } from "../commands/doctor.ts";
import type { SetupStep } from "../commands/setup.ts";
import { installLayout, readMarker, type UpdatePlan, type UpdateResult } from "../core/update.ts";
import type { SelfUpdateView } from "../serve/self-update.ts";
import type { EngineClient } from "../serve/client.ts";
import { makeApiKeyAccess, type ApiKeyAccess } from "./engine-apikey.ts";
import { EngineCallError, makeEngineCalls, type EngineCalls, engineError } from "./engine-calls.ts";
import { harnessMethods } from "./engine-harness.ts";
import { checkHours, gbrainUpdateMethods } from "./engine-gbrain-update.ts";
import { captureMethods, folderMethods, scheduleSettingsPatch, summarySettingsPatch } from "./engine-maintenance.ts";
import { discoverMethods } from "./engine-discover.ts";
import { backupMethods } from "./engine-backup.ts";
import { databaseMethods } from "./engine-database.ts";
import { settingsResetMethods } from "./engine-settings-reset.ts";
import { storageMethods } from "./engine-storage.ts";
import { logMethods } from "./engine-logs.ts";
import { brainMethods } from "./engine-brains.ts";
import { firstSetupMethods } from "./engine-first-setup.ts";
import { setupMethods } from "./engine-setup.ts";
import { memoryMethods } from "./engine-memory.ts";
import { feedbackMethods } from "./engine-feedback.ts";
import { backfillMethods } from "./engine-backfill.ts";
import { activityMethods } from "./engine-activity.ts";
import { metricsMethods } from "./engine-metrics.ts";
import { windowMethods } from "./engine-window.ts";
import { flowMethods } from "./engine-onboarding.ts";
import { readAutostart, systemMethods, writeAutostart } from "./engine-system.ts";
import { llmMethods, networkView, type LlmDeps } from "./engine-llm.ts";
import { mapDoctorChecks, mapSetupSteps, mapUpdatePlan, withUpdateProgress } from "./engine-mappers.ts";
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
import { keptMacApp } from "../core/mac-update.ts";
import { VERSION } from "../version.ts";

export { EngineCallError } from "./engine-calls.ts";
export { countAppliedSteps, mapHarnessStatus, pickPlan } from "./engine-harness.ts";
export { mapFolderEntries, mapSchedule, mapWorklogs, schedulePatch } from "./engine-maintenance.ts";
export { mapDoctorChecks, mapEngineStatus, mapSetupSteps, mapUpdatePlan, ollamaComponent, parseLogLine, portConflictAlert } from "./engine-mappers.ts";

export const ENGINE_FEATURES: UiFeatures = {
  mode: "engine",
  serveStop: true,
  ollamaControl: true,
  ingest: true,
  summarySchedule: true,
  worklogs: true,
  updateChannel: false,
};

export interface EngineAdapterDeps {
  ctx: Ctx;
  client: EngineClient;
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
  const paths: Record<string, unknown> = {};
  for (const [field, key] of [["caFile", "caFile"], ["bunPath", "bun"], ["gbrainCliPath", "gbrainCli"], ["ollamaPath", "ollama"]] as const) {
    if (network[field] !== undefined) paths[key] = text(network[field]);
  }
  if (Object.keys(paths).length) out.paths = paths;
  if (network.gbrainSource !== undefined) out.gbrain = { installSource: text(network.gbrainSource) };
  const ollama: Record<string, unknown> = {};
  if (typeof network.ollamaManage === "boolean") ollama.manage = network.ollamaManage;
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

    async controlServer() {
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
      autoStart: (await readAutostart(calls)).enabled,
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

/** The kept previous version (next to the installed exe, or the hidden app next to the macOS app), when it can be swapped back. */
function rollbackTarget(ctx: Ctx): { rollbackVersion?: string } {
  if (hostPlatform.isMac) {
    const kept = keptMacApp(process.execPath, VERSION);
    return kept ? { rollbackVersion: kept.version } : {};
  }
  if (!hostPlatform.canSelfUpdate || !existsSync(installLayout(ctx).old)) return {};
  return { rollbackVersion: readMarker(installLayout(ctx))?.previous?.version ?? "" };
}

function updateMethods(ctx: Ctx, calls: EngineCalls): Pick<EngineAdapter, "getUpdateState" | "checkUpdates" | "updateUpdateSettings" | "applyUpdate"> {
  let lastUpdate: UpdateState | null = null;

  /** The self update progress; null when this engine has none or does not answer (it restarts during an update). */
  async function readProgress(): Promise<SelfUpdateView | null> {
    try {
      const response = await calls.callRaw<SelfUpdateView>("GET", "/update/progress");
      return response.ok ? (response.data ?? null) : null;
    } catch {
      // The engine is between two processes: the page keeps the "updating" banner and asks again.
      return null;
    }
  }

  async function updateState(): Promise<UpdateState> {
    return withUpdateProgress({ ...(await baseState()), ...rollbackTarget(ctx) }, await readProgress());
  }

  async function baseState(): Promise<UpdateState> {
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
        return updateState();
      }
      lastUpdate = mapUpdatePlan(response.data as UpdatePlan, config.update.auto, checkedAt);
      return updateState();
    },

    async updateUpdateSettings(patch) {
      if (patch.channel !== undefined) throw new UiUnavailableError(m("engine-adapter.04"));
      const next: { auto?: boolean; checkIntervalHours?: number } = {};
      if (typeof patch.auto === "boolean") next.auto = patch.auto;
      if (patch.checkIntervalHours !== undefined) next.checkIntervalHours = checkHours(patch.checkIntervalHours);
      if (Object.keys(next).length) await calls.putConfig({ update: next });
      return updateState();
    },

    async applyUpdate(request) {
      const isRollback = request?.rollback === true;
      // Off before going back, or the next automatic check installs the same release again.
      const wasAuto = isRollback && (await calls.getConfig()).update.auto;
      if (wasAuto) await calls.putConfig({ update: { auto: false } });
      const response = await calls.callRaw<UpdateResult | SelfUpdateView>("POST", "/update/apply", isRollback ? { rollback: true } : undefined);
      if (!response.ok) {
        if (wasAuto) await calls.putConfig({ update: { auto: true } });
        if (response.code === "not_implemented") throw new UiUnavailableError(m("engine-adapter.03"));
        throw engineError(response);
      }
      // "updating": the engine downloads, stops the app, swaps and starts the new version by itself; the page follows the progress.
      if (response.code === "updating") return withUpdateProgress(await baseState(), response.data as SelfUpdateView);
      const result = response.data as UpdateResult;
      const config = await calls.getConfig();
      // "manual": nothing was installed, so the new version stays on offer with its download address.
      if (response.code === "manual") {
        lastUpdate = mapUpdatePlan(result, config.update.auto, ctx.now().toISOString());
        return updateState();
      }
      lastUpdate = {
        ...mapUpdatePlan(result, config.update.auto, ctx.now().toISOString()),
        hasUpdate: false,
        status: result.applied ? "idle" : "up_to_date",
        progressPct: result.applied ? 100 : 0,
        releaseNotes: result.applied ? `${m("engine-adapter.05")}${result.installedVersion ?? "-"}${response.next ? ` — ${response.next}` : ""}` : "",
      };
      return updateState();
    },
  };
}

function settingsMethods(deps: EngineAdapterDeps, calls: EngineCalls, apiKey: ApiKeyAccess): Pick<EngineAdapter, "getSettings" | "saveSettings" | "getFeatureSettings" | "saveFeatureSettings"> {
  const { ctx } = deps;

  async function settings(): Promise<SettingsView> {
    const { config, customSetup } = await calls.call<{ config: AppConfig; customSetup?: CustomSetupView }>("GET", "/config");
    return {
      customSetup,
      port: config.port,
      uiPort: config.uiPort,
      hasApiKey: hasSecret(ctx, "api-key"),
      apiKeyMasked: await apiKey.masked(),
      autoStart: (await readAutostart(calls)).enabled,
      language: config.language,
      motion: config.motion,
      network: networkView(config),
      platform: process.platform,
      updateSource: config.update.source,
      externalChecks: config.update.check,
      agentGuide: config.agentGuide.settings,
      hasUpdateToken: hasSecret(ctx, "update-token"),
      ai: { summarize: { enabled: config.summarize.enabled, retentionDays: config.summarize.retentionDays, onStart: config.summarize.onStart, everyMinutes: config.summarize.everyMinutes, parallel: config.summarize.parallel, timeoutSeconds: config.summarize.timeoutSeconds } },
      schedule: { enabled: config.schedule.enabled, days: [...config.schedule.days], times: [...config.schedule.times] },
    };
  }

  return {
    getSettings: settings,
    getFeatureSettings: async () => (await calls.getConfig()).features,
    async saveFeatureSettings(patch) {
      const { choices, ...rest } = patch;
      await calls.putConfig({ features: Object.keys(choices).length ? patch : rest });
    },

    async saveSettings(patch) {
      const configPatch: Record<string, unknown> = {};
      if (patch.port !== undefined) configPatch.port = patch.port;
      if (patch.uiPort !== undefined) configPatch.uiPort = patch.uiPort;
      if (patch.language !== undefined) configPatch.language = patch.language;
      if (patch.motion !== undefined) configPatch.motion = patch.motion;
      if (patch.updateSource !== undefined) configPatch.update = { ...(configPatch.update as object | undefined), source: patch.updateSource ? patch.updateSource.trim() : null };
      if (typeof patch.externalChecks === "boolean") configPatch.update = { ...(configPatch.update as object | undefined), check: patch.externalChecks };
      if (typeof patch.agentGuide === "boolean") configPatch.agentGuide = { settings: patch.agentGuide };
      if (typeof patch.updateToken === "string" && patch.updateToken.trim()) await setSecret(ctx, "update-token", patch.updateToken.trim());
      else if (patch.updateToken === null) deleteSecret(ctx, "update-token");
      const summary = summarySettingsPatch(patch.ai?.summarize);
      if (summary) configPatch.summarize = summary;
      const schedule = scheduleSettingsPatch(patch.schedule);
      if (schedule) configPatch.schedule = schedule;
      if (patch.network) Object.assign(configPatch, networkPatch(patch.network));
      if (Object.keys(configPatch).length) await calls.putConfig(configPatch);
      if (typeof patch.autoStart === "boolean") await writeAutostart(calls, patch.autoStart);
      return settings();
    },
  };
}

export function createEngineAdapter(deps: EngineAdapterDeps): EngineAdapter {
  const calls = makeEngineCalls(deps.ctx, deps.client);
  const apiKey = makeApiKeyAccess(deps.ctx);
  const llm = llmMethods(deps.ctx, calls, apiKey, deps.llm);
  return {
    ...serverMethods(calls),
    ...systemMethods(calls),
    ...onboardingMethods(deps, calls, apiKey),
    ...flowMethods(calls),
    ...harnessMethods(calls),
    ...folderMethods(calls),
    ...discoverMethods(calls),
    ...captureMethods(calls),
    ...updateMethods(deps.ctx, calls),
    ...gbrainUpdateMethods(calls),
    ...settingsMethods(deps, calls, apiKey),
    ...llm,
    ...recommendedMethods(deps.ctx.stateDir, calls, llm.saveLlm),
    ...storageMethods(calls),
    ...settingsResetMethods(calls),
    ...databaseMethods(calls),
    ...backupMethods(calls),
    ...logMethods(calls),
    ...memoryMethods(calls),
    async adminRequest(method, path, body) {
      const answer = await calls.callRaw(method, path, body);
      // A team store that stopped half way still hands over the new account's password.
      if (!answer.ok && answer.code !== "admin_team_incomplete") throw new EngineCallError(answer.code, answer.error?.message ?? answer.code);
      return answer.data;
    },
    ...brainMethods(calls),
    ...firstSetupMethods(calls),
    ...setupMethods(calls),
    ...feedbackMethods(calls),
    ...backfillMethods(calls),
    ...activityMethods(calls),
    ...metricsMethods(calls),
    ...windowMethods(calls),
  };
}
