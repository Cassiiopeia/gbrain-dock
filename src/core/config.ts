import type { Language } from "./i18n.ts";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { defaultDiscoverConfig, type DiscoverConfig } from "./discover-defaults.ts";
import { confirmCopyFolders, migrateDocsConfig, normalizeDocsFolders, type DocsFolder } from "./docs-folders.ts";
import { OLLAMA_DEFAULT_URL, ollamaReleaseUrl } from "./endpoints.ts";
import type { LlmProvider } from "./llm.ts";
import { detectIndent, readJsonObject, readText, writeJsonAtomic } from "./fsutil.ts";
import { PRODUCT_NAME } from "./product.ts";

export type { DocsFolder } from "./docs-folders.ts";

/** How automatic search of the brain picks its prompts (recall.mode). */
export const RECALL_MODES = ["always", "when_needed"] as const;
export type RecallMode = (typeof RECALL_MODES)[number];

/** ~/.gbrain-dock/config.json. Never holds secrets: the API key and MCP token live in secrets/. */
export interface AppConfig {
  version: 1;
  /** gbrain HTTP MCP server port (gbrain serve --http). */
  port: number;
  bind: string;
  /** Local web UI port (tray shell, v0.2). */
  uiPort: number;
  ai: {
    /** The language model provider chosen at onboarding (see core/llm.ts); null until chosen. */
    provider: LlmProvider | null;
    /** Provider base URL; empty uses the provider default (Ollama: ollama.url). */
    baseUrl: string;
    /** Bare model id at the provider (e.g. gpt-4o-mini). */
    model: string;
    /** claude executable for provider claude-cli; null looks for claude on PATH. */
    claudeBin: string | null;
    /** gbrain chat and expansion model strings, kept equal to "<provider prefix>:<model>" by applyLlmChoice. */
    chatModel: string;
    expansionModel: string;
    embeddingModel: string;
    embeddingDimensions: number;
    /** false: "start without embeddings": no Ollama is installed, started or probed, no embedding pass runs, and the brain is switched to keyword search. */
    isEmbeddingEnabled: boolean;
  };
  ollama: {
    url: string;
    /** Model name pulled into the local Ollama. */
    embeddingModel: string;
    /** Where the Ollama download comes from when Ollama is missing (Windows zip or macOS tgz); a mirror URL works too. */
    releaseUrl: string;
    /** true: gbrain-dock serve starts `ollama serve` (paths.ollama) when nothing answers ollama.url, and restarts it when it dies. */
    manage: boolean;
    /** true: ollama.url is an Ollama on another computer (a shared server). gbrain-dock then never downloads, starts or
     *  pulls into a local Ollama; the onboarding only checks that the URL answers and lists the embedding model. */
    remote: boolean;
    /** OLLAMA_MODELS for the Ollama gbrain-dock starts; null keeps Ollama's default (~/.ollama/models). */
    modelsDir: string | null;
    /** true (default): the Ollama gbrain-dock starts ignores every GPU. Most PCs have none, and a small card's driver can crash the embedding model; false lets Ollama use the GPU. */
    cpuOnly: boolean;
  };
  gbrain: {
    /** Version pinned by this gbrain-dock build. */
    pinnedRef: string;
    /** A gbrain source archive (.tar.gz) on an internal server (http/https) or this computer (absolute path), installed
     *  instead of GitHub; null: GitHub. See core/gbrain-source.ts. */
    installSource: string | null;
    /** Name of the legacy bearer token gbrain-dock issues for harness MCP entries. */
    tokenName: string;
    /** File holding the gbrain /admin bootstrap token (GBRAIN_ADMIN_BOOTSTRAP_TOKEN); null starts gbrain without one. */
    adminTokenFile: string | null;
    /** Follow new gbrain versions on GitHub while gbrain-dock serve runs (check, then install with backup and rollback). */
    autoUpdate: boolean;
    /** "stable" follows the stable tag; any other value is a pinned ref (tag or commit) installed once. */
    channel: string;
    /** Hours between automatic checks. */
    checkIntervalHours: number;
  };
  paths: {
    bun: string | null;
    gbrainCli: string | null;
    /** Folder that holds the brain's `.gbrain` (a copied brain lives here); null: the user's home. */
    gbrainHome: string | null;
    ollama: string | null;
    /** Extra CA bundle for TLS interception (NODE_EXTRA_CA_CERTS); never stored in the repo. */
    caFile: string | null;
  };
  /** Company network settings (see core/network.ts). */
  network: {
    /** HTTP(S) proxy URL for every outside request (gbrain-dock, gbrain, bun install, Ollama); null: direct. */
    proxy: string | null;
    /** Hosts that skip the proxy, comma separated (loopback always does). */
    noProxy: string | null;
    /** false turns certificate checks off for every request and child install (last resort for TLS interception). */
    verifyTls: boolean;
    /** npm registry for installing gbrain and its dependencies (a company mirror); null: bun's default. */
    npmRegistry: string | null;
  };
  database: {
    /** Where the first setup makes a new brain: the built-in database, or Dock's own PostgreSQL server. */
    newBrain: "builtin" | "private" | "existing";
    /** The address for "existing"; never holds a password. */
    url: string | null;
  };
  capture: {
    /** Save raw conversation transcripts as sessions/<tool>/<date>/<id> pages. */
    sessions: boolean;
    /** Save Claude Code and Codex conversations by watching their session files. Off until the person turns it on (first setup offers it on). */
    autoSave: boolean;
    /** Mask secret-looking strings before a transcript leaves the machine-local harness. */
    maskSecrets: boolean;
    /** Leave out sessions that are no conversation of a person: runs a tool started itself (temp working folder, fact or title prompts, gbrain-dock's own summary prompts) and greeting-only ones; they are not saved and not summarized. */
    shouldSkipNonConversations: boolean;
  };
  recall: {
    /** Inject brain search results into each main-session prompt. */
    enabled: boolean;
    /** always: search for every prompt; when_needed: only for prompts that point back to earlier work (past words, #numbers). */
    mode: RecallMode;
    minPromptChars: number;
    /** One limit for the whole search of a prompt (documents and memories together). */
    timeoutMs: number;
    /** After a search that timed out or was slow, automatic search rests this long; 0: never rests. */
    pauseSeconds: number;
    limit: number;
    snippetChars: number;
  };
  /** Language of the UI, tray and messages, and of the text written into harness instruction blocks (zh-CN uses English there). */
  language: Language;
  /** Screen motion of the web UI: as the system says, or reduced. */
  motion: "system" | "reduce";
  /** What a person chose about the trial features (core/trial-features.ts). */
  features: import("./trial-features.ts").FeatureSettings;
  /** Document folders imported into gbrain: only folders whose documents changed are imported again. */
  docsFolders: DocsFolder[];
  ingest: {
    /** Source of a docs folder added without one. */
    source: string;
    workers: number;
    /** Pass --allow-noncanonical-root (the source root registered in gbrain is not the folder itself). */
    allowNoncanonicalRoot: boolean;
    /** Upper limits of one run; a step that keeps reporting progress may use all of it. */
    importTimeoutMinutes: number;
    embedTimeoutMinutes: number;
    /** A step that prints nothing for this long is stopped (it is stuck, not slow). */
    stallMinutes: number;
  };
  summarize: {
    /** Summarize captured sessions into worklog pages during maintenance. */
    enabled: boolean;
    /** Summaries go through the provider and model in ai (see core/llm.ts). */
    timeoutSeconds: number;
    /** Longer transcripts keep only their tail. */
    maxTranscriptChars: number;
    /** Raw session pages of summarized sessions older than this many days are deleted (soft); 0 keeps them. */
    retentionDays: number;
    /** Model tried once when the main one fails (timeout, error, empty answer); empty turns it off. Same provider as ai. */
    fallbackModel: string;
    /** Reasoning effort for summaries (minimal, low, medium, high); empty sends nothing. */
    effort: string;
    /** Also summarize sessions once when gbrain-dock starts (the gbrain server stays up: only changed sessions are read). */
    onStart: boolean;
    /** Summarize changed sessions again every this many minutes while gbrain-dock runs; 0 turns it off. */
    everyMinutes: number;
    /** Sessions sent to the model at the same time (1 to 6). */
    parallel: number;
  };
  schedule: {
    /** Run maintenance (import, embed, summarize) on the days and times below while gbrain-dock serve runs. */
    enabled: boolean;
    /** mon tue wed thu fri sat sun */
    days: string[];
    /** Local times, HH:MM. */
    times: string[];
  };
  update: {
    /** false: gbrain-dock never asks the internet by itself whether a newer GBrain-Dock or gbrain exists (closed networks). */
    check: boolean;
    /**
     * Install a newer release by itself while gbrain-dock serve runs. On unless config.json says otherwise; isolated (--home)
     * and headless runs apply it only when config.json sets it (see core/update-auto.ts).
     */
    auto: boolean;
    /** Hours between release checks of gbrain-dock serve (the first check comes after two minutes at most). */
    checkIntervalHours: number;
    /** Release feed URL (latest.json); null: the GitHub Releases of this project. */
    source: string | null;
    /** false: accept the feed host's certificate unverified (network.verifyTls=false does it for every request). */
    verifyTls: boolean;
  };
  /** What the instruction files of Claude Code, Codex and Antigravity get besides the brain-first block. */
  agentGuide: {
    /** true: also write how to change gbrain-dock settings, so the agent does it instead of the user. */
    settings: boolean;
  };
  /** Team brains this PC reads over MCP (src/brains/brains.ts); their keys are secrets, not here. */
  teamBrains: TeamBrain[];
  /** Admin mode: the management server of a shared gbrain (src/admin/); its key is a stored secret. null: not an admin PC. */
  management: { url: string } | null;
  /** Document folder discovery: scan limits, exclusions and AI use. */
  discover: DiscoverConfig;
  logs: {
    /** Rotated log copies older than this many days are removed; 0 keeps them until rotation drops them. */
    retentionDays: number;
    /** Log sources the support export holds (src/logs/sources.ts ids). */
    exportSources: string[];
  };
  metrics: {
    /** Minutes between measurements; 0 turns measuring off. */
    intervalMinutes: number;
    keepDays: number;
    /** A warning shows when the latest value is over the limit; 0 turns that warning off. */
    warn: { serverMs: number; searchMs: number; brainGb: number; pendingSummaries: number };
  };
}

export interface TeamBrain {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  /** Also offered to the AI tools gbrain-dock connected, as their own MCP entry. */
  tools?: boolean;
  /** What this PC was called when it joined with an invite. */
  device?: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  version: 1,
  port: 3131,
  bind: "127.0.0.1",
  uiPort: 3132,
  ai: {
    provider: null,
    baseUrl: "",
    model: "",
    claudeBin: null,
    chatModel: "",
    expansionModel: "",
    embeddingModel: "ollama:embeddinggemma",
    embeddingDimensions: 768,
    isEmbeddingEnabled: true,
  },
  ollama: {
    url: OLLAMA_DEFAULT_URL,
    embeddingModel: "embeddinggemma",
    releaseUrl: ollamaReleaseUrl(),
    manage: false,
    remote: false,
    modelsDir: null,
    cpuOnly: true,
  },
  gbrain: {
    pinnedRef: "github:garrytan/gbrain#stable",
    installSource: null,
    tokenName: PRODUCT_NAME,
    adminTokenFile: null,
    autoUpdate: true,
    channel: "stable",
    checkIntervalHours: 24,
  },
  paths: { bun: null, gbrainCli: null, gbrainHome: null, ollama: null, caFile: null },
  network: { proxy: null, noProxy: null, verifyTls: true, npmRegistry: null },
  database: { newBrain: "builtin", url: null },
  capture: { sessions: true, autoSave: false, maskSecrets: true, shouldSkipNonConversations: true },
  features: { choices: {}, seen: [], answeredHighlights: [], recommendedBaseline: "", recommendedBefore: "" },
  recall: { enabled: true, mode: "always", minPromptChars: 8, timeoutMs: 8000, pauseSeconds: 60, limit: 5, snippetChars: 400 },
  language: "system",
  motion: "system",
  docsFolders: [],
  ingest: {
    source: "common",
    workers: 4,
    allowNoncanonicalRoot: true,
    importTimeoutMinutes: 120,
    embedTimeoutMinutes: 240,
    stallMinutes: 10,
  },
  summarize: {
    enabled: true,
    timeoutSeconds: 600,
    maxTranscriptChars: 60000,
    retentionDays: 0,
    fallbackModel: "",
    effort: "",
    onStart: true,
    everyMinutes: 60,
    parallel: 3,
  },
  schedule: { enabled: false, days: ["mon", "tue", "wed", "thu", "fri"], times: ["12:00", "17:20"] },
  update: { check: true, auto: true, checkIntervalHours: 1, source: null, verifyTls: true },
  discover: defaultDiscoverConfig(),
  agentGuide: { settings: false },
  teamBrains: [],
  management: null,
  logs: { retentionDays: 0, exportSources: ["app", "gbrain", "maintenance", "ollama", "window", "update"] },
  metrics: { intervalMinutes: 15, keepDays: 30, warn: { serverMs: 2000, searchMs: 5000, brainGb: 0, pendingSummaries: 0 } },
};

function merge<T>(base: T, over: unknown): T {
  if (over === null || typeof over !== "object" || Array.isArray(over) || base === null || typeof base !== "object" || Array.isArray(base)) {
    return (over === undefined ? base : (over as T));
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(over as Record<string, unknown>)) {
    out[key] = key in out ? merge(out[key], value) : value;
  }
  return out as T;
}

/** Whether gbrain-dock starts and watches an Ollama on this computer: asked for (ollama.manage), not a remote one, and embeddings are on. */
export function managesOllama(config: Pick<AppConfig, "ollama" | "ai">): boolean {
  return config.ai.isEmbeddingEnabled && config.ollama.manage && !config.ollama.remote;
}

/** Values from outside config.json (core/custom-setup.ts): `defaults` under the file, `forced` over it in order */
export interface ConfigOverlay {
  defaults: Record<string, unknown>;
  forced: Record<string, unknown>[];
}

const overlayReaders = new Map<string, () => ConfigOverlay>();

export function registerConfigOverlay(stateDir: string, read: () => ConfigOverlay): void {
  overlayReaders.set(stateDir, read);
}

export function configPath(stateDir: string): string {
  return join(stateDir, "config.json");
}

/**
 * Defaults overlaid with the saved file; an unreadable file yields defaults (doctor reports it).
 * Older docs folder settings are converted once: the file is rewritten in the new form (the original kept as
 * config.json.pre-docs-folders) so the conversion does not run again.
 */
/** Entries only the program writes into its folder; a CA file or a preset put there by hand is not one of them. */
const PROGRAM_ENTRIES = ["run", "logs", "harness-sync.json", "install-manifest.json", "autostart.json", "metrics.jsonl"];

const hasRunBefore = (stateDir: string): boolean => PROGRAM_ENTRIES.some((name) => existsSync(join(stateDir, name)));

/** Sections a config file only holds all at once when the program wrote the defaults into it. */
const WHOLE_FILE_KEYS = ["port", "uiPort", "recall", "paths"];

export function loadConfig(stateDir: string): AppConfig {
  const file = configPath(stateDir);
  const overlay = overlayReaders.get(stateDir)?.() ?? { defaults: {}, forced: [] };
  const base = merge(structuredClone(DEFAULT_CONFIG), overlay.defaults);
  const withForced = (config: AppConfig): AppConfig => overlay.forced.reduce<AppConfig>((result, layer) => merge(result, layer), config);
  if (!existsSync(file)) return withForced(base);
  // A UTF-8 BOM (Notepad, PowerShell 5) is accepted; an unreadable config falls back to defaults and doctor reports the broken file.
  const read = readJsonObject(file);
  if (read.state !== "ok") return withForced(base);
  const raw = read.value;
  // A file without the choice is pinned before later loads see the program's own files: off on an install that already
  // ran (the old default), on for a file placed before the first run (a preset)
  const capture = raw.capture ?? {};
  const isMaskSetByCustomSetup = "maskSecrets" in ((overlay.defaults.capture as object | undefined) ?? {});
  const legacy = !isMaskSetByCustomSetup && typeof capture === "object" && !Array.isArray(capture) && !("maskSecrets" in capture);
  if (legacy) raw.capture = { ...capture, maskSecrets: hasRunBefore(stateDir) ? false : DEFAULT_CONFIG.capture.maskSecrets };
  // A stored "en" without a choice record: a file the program wrote whole holds the old default, a sparse file holds what the person set.
  const unrecordedEnglish = raw.language === "en" && raw.languageChosen === undefined;
  const oldDefault = unrecordedEnglish && WHOLE_FILE_KEYS.every((key) => key in raw);
  if (unrecordedEnglish && !oldDefault) raw.languageChosen = true;
  if (oldDefault) raw.language = "system";
  if (migrateDocsConfig(raw) || legacy || unrecordedEnglish) saveMigrated(file, raw);
  const config = withForced(merge(base, raw));
  config.docsFolders = normalizeDocsFolders(config.docsFolders, config.ingest.source);
  if (config.docsFolders.some((entry) => entry.exclude && !entry.copyFolder)) {
    const original = readJsonObject(`${file}.pre-docs-folders`);
    if (original.state === "ok") confirmCopyFolders(config.docsFolders, original.value);
  }
  return config;
}

function saveMigrated(file: string, raw: Record<string, unknown>): void {
  const backup = `${file}.pre-docs-folders`;
  try {
    if (!existsSync(backup)) copyFileSync(file, backup);
    writeJsonAtomic(file, raw, { indent: detectIndent(readText(file)) });
  } catch {
    // A read-only or locked file keeps the old form; it is converted in memory again on the next load.
  }
}
