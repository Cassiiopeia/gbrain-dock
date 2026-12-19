// The one place that knows how Windows, macOS and Linux differ for gbrain-dock: executable names, install folders,
// where Ollama and bun live, whether the app can replace itself, how a file is shown in the file manager, how paths are
// compared, and where a sign-in start entry may point. Callers take a Platform (default: the host) instead of branching
// on process.platform; tests pass platformFor("darwin") with fake paths.

import { posix, win32 } from "node:path";
import type { Ctx } from "./context.ts";
import { RELEASES_PAGE } from "./endpoints.ts";
import { CLI_NAME, DISPLAY_NAME, PRODUCT_NAME } from "./product.ts";

export type PlatformId = "win32" | "darwin" | "linux";
type CtxPaths = Pick<Ctx, "home" | "env" | "installDir">;
type PlatformPath = typeof posix;

export interface LaunchCommand {
  command: string;
  args: string[];
  /** Windows only: pass the arguments without re-quoting (Explorer's /select,"path"). */
  verbatim?: boolean;
}

export interface Platform {
  readonly id: PlatformId;
  readonly arch: string;
  readonly isWindows: boolean;
  readonly isMac: boolean;
  readonly path: PlatformPath;
  readonly bunExe: string;
  readonly ollamaExe: string;
  /** The app's own executable name (gbrain-dock.exe, gbrain-dock inside the macOS bundle). */
  readonly appExe: string;
  /** Folder for bun, downloads and (Windows) the installed exe. */
  installDir(home: string, env: Record<string, string | undefined>): string;
  /** Where the Ollama gbrain-dock installs lives. */
  ollamaDir(ctx: CtxPaths): string;
  /** Places an existing Ollama may be, best first (PATH is searched by the caller). */
  ollamaCandidates(ctx: CtxPaths): string[];
  /** True when the Ollama in ollamaDir is the archive gbrain-dock extracted, not one the user installed. */
  ollamaOwnedByDock(ctx: CtxPaths, exists: (path: string) => boolean): boolean;
  /** Places a bun may be besides PATH (a Finder-launched app has a minimal PATH). */
  bunCandidates(ctx: CtxPaths): string[];
  /** The running exe can be replaced in place by the update machinery. */
  readonly canSelfUpdate: boolean;
  /** Key of this platform in latest.json `platforms`. */
  feedKey(): string;
  /** Manual download of a release for platforms that cannot self-update; the releases page when the feed has no entry. */
  manualDownloadUrl(feed: { platforms: Record<string, { url: string } | undefined> }): string;
  /** A native management window exists (Windows only). */
  readonly nativeWindow: boolean;
  openFolderCommand(folder: string): LaunchCommand;
  revealCommand(file: string): LaunchCommand;
  /** Default-browser command, or null when this platform has none. */
  openUrlCommand(url: string): string[] | null;
  /** `child` is `parent` or inside it; case-insensitive only on Windows. */
  contains(parent: string, child: string): boolean;
  /** The .app bundle a macOS executable path lives in, else null. */
  appBundle(execPath: string): string | null;
  /** Sign-in start: where the entry lives and whether an executable path may be registered. */
  readonly autostart: { kind: "registry" | "launchagent" | "none"; checkLocation(exe: string, home: string): AutostartLocation };
}

export type AutostartLocation = { ok: true } | { ok: false; reason: "translocated" | "disk_image" | "outside_applications"; message: string };

const MAC_ICON_HINT = "move the app into the Applications folder, start it from there, then turn sign-in start on again";

function macLocation(exe: string, home: string): AutostartLocation {
  if (exe.includes("/AppTranslocation/")) return { ok: false, reason: "translocated", message: `${exe} runs from a temporary Gatekeeper location, which is gone after sign-in; ${MAC_ICON_HINT}` };
  if (exe.startsWith("/Volumes/")) return { ok: false, reason: "disk_image", message: `${exe} runs from a disk image or external volume; ${MAC_ICON_HINT}` };
  if (!exe.startsWith("/Applications/") && !exe.startsWith(`${home.replace(/\/+$/, "")}/Applications/`)) return { ok: false, reason: "outside_applications", message: `${exe} is outside /Applications and ~/Applications; ${MAC_ICON_HINT}` };
  return { ok: true };
}

const normalize = (platform: PlatformPath, path: string) => platform.normalize(path).replace(/[\\/]+$/, "");

function contains(path: PlatformPath, caseInsensitive: boolean, parent: string, child: string): boolean {
  const fold = (value: string) => (caseInsensitive ? value.toLowerCase() : value);
  const p = fold(normalize(path, parent));
  const c = fold(normalize(path, child));
  return c === p || c.startsWith(`${p}${path.sep}`);
}

const MAC_OLLAMA_APP = ["Applications", "Ollama.app", "Contents", "Resources", "ollama"];

/** The description of one platform; arch is the CPU name of process.arch (arm64, x64). */
export function platformFor(id: string, arch: string = process.arch): Platform {
  const os: PlatformId = id === "win32" ? "win32" : id === "darwin" ? "darwin" : "linux";
  const path = os === "win32" ? win32 : posix;
  const isWindows = os === "win32";
  const isMac = os === "darwin";
  const bunExe = isWindows ? "bun.exe" : "bun";
  const ollamaExe = isWindows ? "ollama.exe" : "ollama";
  const ollamaDir = (ctx: CtxPaths) => (isWindows ? path.join(ctx.env.LOCALAPPDATA || path.join(ctx.home, "AppData", "Local"), "Programs", "Ollama") : path.join(ctx.installDir, "ollama"));
  return {
    id: os,
    arch,
    isWindows,
    isMac,
    path,
    bunExe,
    ollamaExe,
    appExe: isWindows ? `${CLI_NAME}.exe` : CLI_NAME,
    installDir(home, env) {
      if (isWindows) return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), PRODUCT_NAME);
      if (isMac) return path.join(home, "Library", "Application Support", PRODUCT_NAME);
      return path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), PRODUCT_NAME);
    },
    ollamaDir,
    ollamaCandidates(ctx) {
      if (isWindows) return ctx.env.LOCALAPPDATA ? [path.join(ctx.env.LOCALAPPDATA, "Programs", "Ollama", ollamaExe)] : [];
      const own = path.join(ollamaDir(ctx), ollamaExe);
      if (!isMac) return [own, "/usr/local/bin/ollama", "/usr/bin/ollama"];
      return [own, path.join("/", ...MAC_OLLAMA_APP), path.join(ctx.home, ...MAC_OLLAMA_APP), "/usr/local/bin/ollama", "/opt/homebrew/bin/ollama"];
    },
    ollamaOwnedByDock(ctx, exists) {
      const dir = ollamaDir(ctx);
      if (!exists(path.join(dir, ollamaExe))) return false;
      // The official Windows installer leaves an uninstaller and a tray app next to ollama.exe; the zip has neither.
      return isWindows ? !exists(path.join(dir, "unins000.exe")) && !exists(path.join(dir, "ollama app.exe")) : true;
    },
    bunCandidates(ctx) {
      const bunInstall = ctx.env.BUN_INSTALL ? [path.join(ctx.env.BUN_INSTALL, "bin", bunExe)] : [];
      return [...bunInstall, path.join(ctx.home, ".bun", "bin", bunExe), ...(isMac ? ["/opt/homebrew/bin/bun", "/usr/local/bin/bun"] : [])];
    },
    canSelfUpdate: isWindows,
    feedKey: () => `${os}-${arch}`,
    manualDownloadUrl: (feed) => feed.platforms[`${os}-${arch}`]?.url ?? RELEASES_PAGE,
    nativeWindow: isWindows,
    openFolderCommand: (folder) => (isWindows ? { command: "explorer.exe", args: [folder.replace(/\//g, "\\")] } : { command: isMac ? "open" : "xdg-open", args: [folder] }),
    revealCommand(file) {
      if (isWindows) return { command: "explorer.exe", args: [`/select,"${file.replace(/\//g, "\\")}"`], verbatim: true };
      if (isMac) return { command: "open", args: ["-R", file] };
      return { command: "xdg-open", args: [file.replace(/[\\/][^\\/]*$/, "")] };
    },
    openUrlCommand: (url) => (isWindows ? ["rundll32.exe", "url.dll,FileProtocolHandler", url] : isMac ? ["/usr/bin/open", url] : null),
    contains: (parent, child) => contains(path, isWindows, parent, child),
    appBundle: (execPath) => /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1] ?? null,
    autostart: { kind: isWindows ? "registry" : isMac ? "launchagent" : "none", checkLocation: (exe, home) => (isMac ? macLocation(exe, home) : { ok: true }) },
  };
}

/** The host's platform, picked once. */
export const hostPlatform: Platform = platformFor(process.platform, process.arch);

/** Where macOS keeps the app bundle by default. */
export function macBundlePaths(home: string): string[] {
  return [`/Applications/${DISPLAY_NAME}.app`, `${home.replace(/\/+$/, "")}/Applications/${DISPLAY_NAME}.app`];
}

/** `ps -axo pid=,args=` output as pid and command line. */
export function parseProcessList(text: string): { pid: number; args: string }[] {
  const rows: { pid: number; args: string }[] = [];
  // Windows output ends its lines with CRLF: "." does not match "\r", so the line is cut at both separators
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match) rows.push({ pid: Number(match[1]), args: match[2] });
  }
  return rows;
}
