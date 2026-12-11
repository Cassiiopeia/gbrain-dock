// Defaults of config.discover (the document folder discovery): which folders the scan never enters, which file
// extensions count as documents and which folder names inside a git repository are worth looking into.

import { LANGUAGES, m } from "./i18n.ts";

/**
 * Folder names (case-insensitive, any depth) the scan never enters: system and program folders, caches, virtual
 * environments, build output, backup and antivirus data, container and WSL data. Folders starting with "." are always skipped.
 */
export const DEFAULT_DISCOVER_EXCLUDE_DIRS: readonly string[] = [
  "node_modules", "appdata", "windows", "windows.old", "windowsapps", "program files", "program files (x86)", "programdata",
  "$recycle.bin", "system volume information", "recovery", "$winreagent", "$sysreset", "msocache", "perflogs", "intel",
  "documents and settings", "application data", "local settings", "onedrivetemp", "temp", "tmp",
  "venv", "env", "__pycache__", "site-packages", "target", "build", "dist", "out", "bin", "obj", "coverage",
  "cache", "caches", "vendor", "third_party", "pods", "packages",
  "docker", "dockerdesktop", "docker_data", "wsl", "wslg", "lxss",
  "avast software", "kaspersky lab", "mcafee", "symantec", "eset", "malwarebytes", "windows defender",
  "backup", "backups", "$windows.~bt", "$windows.~ws", "gbrain-dock-backups",
];

/** Absolute path prefixes (forward slashes, case-insensitive) the scan never enters; "//wsl$" is the WSL share. */
export const DEFAULT_DISCOVER_EXCLUDE_PATHS: readonly string[] = ["//wsl$", "//wsl.localhost"];

/** Extensions the discovery counts (gbrain imports .md and .mdx; .markdown is counted but not added to a folder entry). */
export const DISCOVER_EXTENSIONS = [".md", ".markdown", ".mdx"] as const;
export const DEFAULT_DISCOVER_EXTENSIONS: readonly string[] = [".md"];

/** Documentation folder names of every language (locale key discover.docDirs), so a new language adds its own. */
function localizedDocDirs(): string[] {
  return LANGUAGES.flatMap(({ id }) => m("discover.docDirs", {}, id).split(",")).map((name) => name.trim().toLowerCase()).filter(Boolean);
}

/** Folder names inside a git repository the scan descends into (and everything below them). */
export const DEFAULT_DISCOVER_REPO_DOC_DIRS: readonly string[] = [
  "docs", "doc", "documentation", "wiki", "notes", "note", "manual", "manuals", "guide", "guides", "spec", "specs",
  "design", "adr", "rfc", "rfcs", "handbook", "knowledge", "memo", "memos", "report", "reports",
  ...localizedDocDirs(),
];

export interface DiscoverConfig {
  /** Refine the heuristic recommendation with the configured chat model (metadata only). */
  ai: boolean;
  /** Extensions counted as documents: .md, .markdown, .mdx. */
  extensions: string[];
  excludeDirs: string[];
  excludePaths: string[];
  repoDocDirs: string[];
  /** Absolute folders scanned first in addition to the user's known folders and the fixed drives. */
  extraRoots: string[];
  /** Folder levels below a scan start that are looked at outside git repositories. */
  maxDepth: number;
  /** Seconds one AI request may take (a slow gateway can need 25 seconds for ten folders). */
  aiTimeoutSeconds: number;
  /** Folders per AI request. */
  aiBatchSize: number;
  /** AI requests in flight at the same time. */
  aiParallel: number;
  /** Ask the model not to think before answering (chat_template_kwargs.enable_thinking=false); a gateway that refuses it is asked again without. */
  aiNoThinking: boolean;
}

export function defaultDiscoverConfig(): DiscoverConfig {
  return {
    ai: true,
    extensions: [...DEFAULT_DISCOVER_EXTENSIONS],
    excludeDirs: [...DEFAULT_DISCOVER_EXCLUDE_DIRS],
    excludePaths: [...DEFAULT_DISCOVER_EXCLUDE_PATHS],
    repoDocDirs: [...DEFAULT_DISCOVER_REPO_DOC_DIRS],
    extraRoots: [],
    maxDepth: 4,
    aiTimeoutSeconds: 180,
    aiBatchSize: 10,
    aiParallel: 2,
    aiNoThinking: true,
  };
}

function stringList(value: unknown, fallback: readonly string[]): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim()) : [...fallback];
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isInteger(value) ? Math.min(Math.max(value, min), max) : fallback;
}

/** The saved discover settings with unusable values replaced by the defaults (config.json is edited by hand). */
export function cleanDiscoverConfig(value: unknown): DiscoverConfig {
  const base = defaultDiscoverConfig();
  const input = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const extensions = stringList(input.extensions, base.extensions)
    .map((ext) => (ext.startsWith(".") ? ext : `.${ext}`).toLowerCase())
    .filter((ext, index, all) => (DISCOVER_EXTENSIONS as readonly string[]).includes(ext) && all.indexOf(ext) === index);
  const depth = typeof input.maxDepth === "number" && Number.isInteger(input.maxDepth) ? input.maxDepth : base.maxDepth;
  return {
    ai: typeof input.ai === "boolean" ? input.ai : base.ai,
    extensions: extensions.length ? extensions : base.extensions,
    excludeDirs: stringList(input.excludeDirs, base.excludeDirs).map((name) => name.toLowerCase()),
    excludePaths: stringList(input.excludePaths, base.excludePaths).map((path) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()),
    repoDocDirs: stringList(input.repoDocDirs, base.repoDocDirs).map((name) => name.toLowerCase()),
    extraRoots: stringList(input.extraRoots, base.extraRoots),
    maxDepth: Math.min(Math.max(depth, 1), 8),
    aiTimeoutSeconds: boundedInt(input.aiTimeoutSeconds, base.aiTimeoutSeconds, 10, 900),
    aiBatchSize: boundedInt(input.aiBatchSize, base.aiBatchSize, 1, 30),
    aiParallel: boundedInt(input.aiParallel, base.aiParallel, 1, 4),
    aiNoThinking: typeof input.aiNoThinking === "boolean" ? input.aiNoThinking : base.aiNoThinking,
  };
}
