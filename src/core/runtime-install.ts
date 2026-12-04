// Automatic bun and gbrain provisioning for a clean PC (no bun, no git, maybe no npm).
// bun: the official release zip for this platform (bun-windows-x64.zip, bun-darwin-aarch64.zip, ...) from GitHub
// Releases, checked against SHASUMS256.txt, goes to <installDir>/bun/bun(.exe). When GitHub cannot be reached, the
// compiled gbrain-dock binary is linked as <installDir>/bun-embedded/bun(.exe):
// it embeds the bun runtime and acts as bun when BUN_BE_BUN=1 is set (every gbrain child of gbrain-dock gets it).
// gbrain: `bun install -g <pinnedRef>`; bun fetches github: specs as tarballs, so git is not needed.

import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { gbrainEnv, type Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { execWithTlsFallback } from "./tls.ts";
import { downloadDir, downloadFile, extractZip, fetchText, findSha256, realSpawnRun, saveConfigValues, tlsFetch, type FetchFn, type ProgressFn, type SpawnRun } from "./download.ts";
import { errorMessage } from "./errors.ts";
import { findBun, findGbrainCli } from "./gbrain.ts";

/** bun's release asset name for a platform and CPU. */
export function bunAssetName(platform: string = process.platform, arch: string = process.arch): string {
  if (platform === "darwin") return arch === "arm64" ? "bun-darwin-aarch64" : "bun-darwin-x64";
  if (platform === "linux") return arch === "arm64" ? "bun-linux-aarch64" : "bun-linux-x64";
  return "bun-windows-x64";
}

export function bunReleaseUrl(platform: string = process.platform, arch: string = process.arch): string {
  return `https://github.com/oven-sh/bun/releases/latest/download/${bunAssetName(platform, arch)}.zip`;
}

/** Kept for callers that name the Windows asset directly. */
export const BUN_RELEASE_URL = bunReleaseUrl();
const BUN_EXE = process.platform === "win32" ? "bun.exe" : "bun";

export interface RuntimeInstallOpts {
  onProgress?: ProgressFn;
  fetch?: FetchFn;
  spawn?: SpawnRun;
  /** Path of the running executable (tests); defaults to process.execPath. */
  execPath?: string;
}

export function bunInstallDir(ctx: Ctx): string {
  return join(ctx.installDir, "bun");
}

export function embeddedBunPath(ctx: Ctx): string {
  return join(ctx.installDir, "bun-embedded", BUN_EXE);
}

/** True when this process is a compiled gbrain-dock.exe (its runtime can act as bun with BUN_BE_BUN=1). */
export function isCompiledDock(execPath = process.execPath): boolean {
  // Split on both separators: a Windows path must read the same on the Linux CI runner.
  const name = execPath.split(/[\\/]/).pop() ?? execPath;
  return !/^bun(\.exe)?$/i.test(name) && !/^node(\.exe)?$/i.test(name);
}

export const BUN_MANUAL =
  process.platform === "win32"
    ? "install bun (https://bun.sh: powershell -c \"irm bun.sh/install.ps1 | iex\"), or download bun-windows-x64.zip from https://github.com/oven-sh/bun/releases and set gbrain-dock config --set paths.bun=<bun.exe> --apply"
    : "install bun (https://bun.sh: curl -fsSL https://bun.sh/install | bash), then gbrain-dock config --set paths.bun=<path to bun> --apply";

/**
 * A bun for gbrain: the one already found, else the release zip, else the running gbrain-dock.exe linked as bun.exe.
 * The link is named bun.exe because gbrain treats any other process.execPath as a compiled gbrain binary.
 */
export async function installBun(ctx: Ctx, opts: RuntimeInstallOpts = {}): Promise<{ bun: string; via: "present" | "download" | "embedded"; bytes: number; note?: string }> {
  const present = findBun(ctx);
  if (present) return { bun: present, via: "present", bytes: 0 };
  let downloadError: string;
  try {
    const fetchFn = await tlsFetch(ctx, opts.fetch);
    const fileName = basename(new URL(bunReleaseUrl()).pathname);
    opts.onProgress?.({ phase: "bun: checksums", pct: null, bytes: 0, total: null });
    const sums = await fetchText(fetchFn, bunReleaseUrl().replace(/[^/]+$/, "SHASUMS256.txt"));
    const sha256 = sums ? findSha256(sums, fileName) : null;
    if (!sha256) throw new DockError("bun_sums_missing", `SHASUMS256.txt of the bun release lists no ${fileName}`);
    const zip = join(downloadDir(ctx), fileName);
    const { bytes } = await downloadFile(bunReleaseUrl(), zip, { fetch: fetchFn, onProgress: opts.onProgress, phase: "bun: download", sha256, timeoutMs: 120_000 });
    const target = bunInstallDir(ctx);
    const staging = `${target}.extract`;
    rmSync(staging, { recursive: true, force: true });
    opts.onProgress?.({ phase: "bun: extract", pct: null, bytes, total: bytes });
    await extractZip(zip, staging, opts.spawn ?? realSpawnRun, ctx.env);
    const extracted = [join(staging, bunAssetName(), BUN_EXE), join(staging, BUN_EXE)].find((path) => existsSync(path));
    if (!extracted) throw new DockError("bun_install_failed", `${fileName} has no ${BUN_EXE}`);
    mkdirSync(target, { recursive: true });
    const bun = join(target, BUN_EXE);
    rmSync(bun, { force: true });
    renameSync(extracted, bun);
    rmSync(staging, { recursive: true, force: true });
    rmSync(zip, { force: true });
    if (process.platform !== "win32") chmodSync(bun, 0o755);
    saveConfigValues(ctx, [[["paths", "bun"], bun]]);
    return { bun, via: "download", bytes };
  } catch (e) {
    // GitHub unreachable or the archive is bad: fall back to the runtime inside gbrain-dock.exe.
    downloadError = errorMessage(e);
  }
  const exe = opts.execPath ?? process.execPath;
  if (!isCompiledDock(exe)) throw new DockError("bun_install_failed", `bun download failed: ${downloadError}`, BUN_MANUAL);
  const link = embeddedBunPath(ctx);
  mkdirSync(join(link, ".."), { recursive: true });
  rmSync(link, { force: true });
  try {
    linkSync(exe, link);
  } catch {
    // A hard link needs the same volume; a copy works everywhere.
    copyFileSync(exe, link);
  }
  saveConfigValues(ctx, [[["paths", "bun"], link]]);
  return { bun: link, via: "embedded", bytes: statSync(link).size, note: `bun download failed (${downloadError}); using the bun runtime inside gbrain-dock.exe` };
}

/** config.network.npmRegistry when set (a company mirror); null keeps bun's own setting (registry.npmjs.org). */
export async function pickNpmRegistry(ctx: Ctx, _fetchFn?: FetchFn): Promise<string | null> {
  if (userSetRegistry(ctx)) return null;
  return ctx.config.network.npmRegistry ? ctx.config.network.npmRegistry.replace(/\/+$/, "") : null;
}

function userSetRegistry(ctx: Ctx): boolean {
  return Boolean(ctx.env.BUN_CONFIG_REGISTRY || ctx.env.npm_config_registry || ctx.env.NPM_CONFIG_REGISTRY);
}


/** Environment for `bun install -g` and for gbrain children: BUN_BE_BUN for the embedded runtime, TLS per the update settings. */
export function bunInstallEnv(ctx: Ctx, registry: string | null): Record<string, string> {
  const env = gbrainEnv(ctx, { BUN_BE_BUN: "1" });
  env.BUN_INSTALL = ctx.env.BUN_INSTALL || join(ctx.home, ".bun");
  if (registry) env.BUN_CONFIG_REGISTRY = registry;
  if (ctx.config.update.verifyTls === false || ctx.config.network.verifyTls === false) env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  return env;
}

export const GBRAIN_MANUAL = (ctx: Ctx) => `bun install -g ${ctx.config.gbrain.pinnedRef}  (behind TLS interception set NODE_EXTRA_CA_CERTS or NODE_TLS_REJECT_UNAUTHORIZED=0; without npmjs access set network.npmRegistry to an npm mirror: gbrain-dock config --set network.npmRegistry=<url> --apply)`;

/** `bun install -g <pinnedRef>` into BUN_INSTALL; afterwards gbrain's cli.ts must exist. */
export async function installGbrainPackage(ctx: Ctx, bun: string, opts: RuntimeInstallOpts = {}): Promise<{ ok: boolean; detail: string; cli: string | null }> {
  const present = findGbrainCli(ctx);
  if (present) return { ok: true, detail: `already installed: ${present}`, cli: present };
  const registry = await pickNpmRegistry(ctx);
  const env = bunInstallEnv(ctx, registry);
  opts.onProgress?.({ phase: `gbrain: bun install -g ${ctx.config.gbrain.pinnedRef}${registry ? ` (registry ${registry})` : ""}`, pct: null, bytes: 0, total: null });
  const spawnRun = opts.spawn ?? realSpawnRun;
  const tailOf = (run: { stdout: string; stderr: string }) => (run.stderr || run.stdout).trim().split("\n").slice(-3).join(" | ");
  const used = registry;
  const argv = [bun, "install", "-g", ctx.config.gbrain.pinnedRef];
  // The certificate policy (network.verifyTls) is applied inside execWithTlsFallback.
  const { run } = await execWithTlsFallback(spawnRun, argv, { env, timeoutMs: 20 * 60_000 }, "bun install -g gbrain");
  if (run.exitCode !== 0) return { ok: false, detail: `bun install exited ${run.exitCode}: ${tailOf(run)}`, cli: null };
  const cli = findGbrainCli({ ...ctx, env: { ...ctx.env, BUN_INSTALL: env.BUN_INSTALL } });
  if (!cli) return { ok: false, detail: `bun install finished but gbrain's src/cli.ts is not under ${env.BUN_INSTALL}`, cli: null };
  if (cli !== findGbrainCli(ctx)) saveConfigValues(ctx, [[["paths", "gbrainCli"], cli]]);
  opts.onProgress?.({ phase: "gbrain: installed", pct: 100, bytes: 0, total: null });
  return { ok: true, detail: `installed ${ctx.config.gbrain.pinnedRef}${used ? ` from ${used}` : ""}`, cli };
}
