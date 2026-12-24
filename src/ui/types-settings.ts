// The settings part of the UI types: the settings form, the summary and automatic-run values, storage and uninstall.

import type { AppConfig } from "../core/config.ts";
import type { StorageLocation } from "../core/contract.ts";
import type { UninstallOptionView } from "../core/uninstall-launch.ts";
import type { UninstallPlanView } from "../uninstall/plan.ts";
import type { SettingsResetView } from "../core/settings-reset.ts";
export type { UninstallPlanView };

/** Company network settings shown and edited in Settings (see core/network.ts). */
export interface NetworkSettings {
  proxy: string | null;
  noProxy: string | null;
  verifyTls: boolean;
  caFile: string | null;
  npmRegistry: string | null;
  ollamaReleaseUrl: string;
  /** The Ollama embeddings go to (config.ollama.url). */
  ollamaUrl: string;
  /** ollama.url is on another computer: never install, start or pull locally. */
  ollamaRemote: boolean;
  /** config.gbrain.installSource; null: GitHub. */
  gbrainSource: string | null;
  /** config.paths: null means found automatically. */
  bunPath: string | null;
  gbrainCliPath: string | null;
  ollamaPath: string | null;
  /** config.ollama.manage */
  ollamaManage: boolean;
}

/** The automatic-run schedule as config.schedule keeps it: weekdays (mon..sun) and HH:MM times. */
export interface ScheduleSettings {
  enabled: boolean;
  days: string[];
  times: string[];
}

/** Summary run settings of the Settings screen (config.summarize). */
export interface SummarySettings {
  enabled: boolean;
  retentionDays: number;
  onStart: boolean;
  everyMinutes: number;
  parallel: number;
  /** One summary may take this long. */
  timeoutSeconds: number;
}

/** Settings fixed by custom setup, and what was left out of its file or environment (never a value). */
export interface CustomSetupView {
  fixed: { key: string; source: "file" | "env" }[];
  problems: { reason: string; key: string | null; where: string }[];
}

export interface SettingsView {
  customSetup?: CustomSetupView;
  port: number;
  uiPort: number;
  /** Release feed override (config.update.source); null: the public GitHub Releases feed. */
  updateSource: string | null;
  externalChecks: boolean;
  /** config.agentGuide.settings */
  agentGuide: boolean;
  hasUpdateToken: boolean;
  hasApiKey: boolean;
  /** Same masked form as OnboardingState.apiKeyMasked. */
  apiKeyMasked: string | null;
  autoStart: boolean;
  language: AppConfig["language"];
  motion: AppConfig["motion"];
  network: NetworkSettings;
  /** win32 | darwin | linux: the UI words autostart and paths per platform. */
  platform: string;
  schedule: ScheduleSettings;
  ai: { summarize: SummarySettings };
}

export interface SettingsPatch {
  port?: number;
  uiPort?: number;
  updateSource?: string | null;
  externalChecks?: boolean;
  agentGuide?: boolean;
  /** Token for a private release feed; null removes it. */
  updateToken?: string | null;
  ai?: { summarize?: Partial<SummarySettings> };
  autoStart?: boolean;
  language?: AppConfig["language"];
  motion?: AppConfig["motion"];
  network?: Partial<NetworkSettings>;
  schedule?: Partial<ScheduleSettings>;
}

export interface UninstallOptions {
  confirmName: string;
  options: UninstallOptionView[];
}

export interface StorageView {
  locations: StorageLocation[];
  /** Sum of the existing locations' sizes. */
  totalBytes: number;
  /** true while some size is still being measured in the background; ask again shortly. */
  sizesPending: boolean;
}

/** The adapter methods of the settings screen's reset and of the uninstall window's size measuring. */
export interface SettingsResetMethods {
  getSettingsReset(): Promise<SettingsResetView>;
  runSettingsReset(keys: string[]): Promise<{ keys: string[]; backup: string }>;
  restoreSettingsReset(): Promise<{ keys: string[] }>;
  /** Stops the size measuring of a closed uninstall window. */
  stopUninstallSizes(): Promise<{ stopped: true }>;
}
