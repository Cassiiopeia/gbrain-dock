// Automatic bun and gbrain provisioning for a clean PC (no bun, no git, maybe no npm).
// bun: the official release zip for this platform (bun-windows-x64.zip, bun-darwin-aarch64.zip, ...) from GitHub
// Releases, checked against SHASUMS256.txt, goes to <installDir>/bun/bun(.exe). When GitHub cannot be reached, the
// compiled gbrain-dock binary is linked as <installDir>/bun-embedded/bun(.exe):
// it embeds the bun runtime and acts as bun when BUN_BE_BUN=1 is set (every gbrain child of gbrain-dock gets it).
// gbrain: `bun install -g <pinnedRef>`; bun fetches github: specs as tarballs, so git is not needed.

import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { gbrainEnv, inheritedNpmEnv, type Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { execWithTlsFallback } from "./tls.ts";
import { downloadDir, downloadFile, extractZip, fetchText, findSha256, realSpawnRun, saveConfigValues, tlsFetch, type FetchFn, type ProgressFn, type SpawnRun } from "./download.ts";
import { errorMessage } from "./errors.ts";
import { PUBLIC_NPM_REGISTRY } from "./endpoints.ts";
import { findBun, findGbrainCli } from "./gbrain.ts";
import { markGbrainInstalledByDock } from "./gbrain-build.ts";
import { prepareGbrainSource } from "./gbrain-source.ts";
import { CLI_NAME } from "./product.ts";
import { maskSecret, redactText } from "./redact.ts";
import { makeAppLog } from "./app-log.ts";
import { spawnHidden } from "./hidden-process.ts";
import { m } from "./i18n.ts";

/** bun's release asset name for a platform and CPU. */
export function bunAssetName(platform: string = process.platform, arch: string = process.arch): string {
  if (platform === "darwin") return arch === "arm64" ? "bun-darwin-aarch64" : "bun-darwin-x64";
  if (platform === "linux") return arch === "arm64" ? "bun-linux-aarch64" : "bun-linux-x64";
  return "bun-windows-x64";
}

export function bunReleaseUrl(platform: string = process.platform, arch: string = process.arch): string {
  return `https://github.com/oven-sh/bun/releases/latest/download/${bunAssetName(platform, arch)}.zip`;
}

const BUN_EXE = process.platform === "win32" ? "bun.exe" : "bun";

export interface RuntimeInstallOpts {
  onProgress?: ProgressFn;
  /** One line of the install log (the install flow's log); without it lines go to logs/gbrain-dock.log. */
  log?: (line: string) => void;
  fetch?: FetchFn;
  spawn?: SpawnRun;
  /** `bun --version` for the log (tests); defaults to running it. */
  bunVersion?: (bun: string, env: Record<string, string>) => Promise<string | null>;
  /** Path of the running executable (tests); defaults to process.execPath. */
  execPath?: string;
}

/** Where install progress and failures are logged: the caller's log (the install flow's), else logs/gbrain-dock.log. */
function installLog(ctx: Ctx, opts: RuntimeInstallOpts): (line: string) => void {
  if (opts.log) return opts.log;
  const sink = makeAppLog(ctx);
  return (line) => sink.info("runtime-install", line);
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
    ? "install bun (https://bun.sh: powershell -c \"irm bun.sh/install.ps1 | iex\"), or download bun-windows-x64.zip from https://github.com/oven-sh/bun/releases and enter the path of bun.exe in Settings > Network > bun path (or ask your AI agent: gbrain-dock config --set paths.bun=<bun.exe> --apply)"
    : "install bun (https://bun.sh: curl -fsSL https://bun.sh/install | bash), then enter its path in Settings > Network > bun path (or ask your AI agent: gbrain-dock config --set paths.bun=<path to bun> --apply)";

/**
 * A bun for gbrain: the one already found, else the release zip, else the running gbrain-dock.exe linked as bun.exe.
 * The link is named bun.exe because gbrain treats any other process.execPath as a compiled gbrain binary.
 */
export async function installBun(ctx: Ctx, opts: RuntimeInstallOpts = {}): Promise<{ bun: string; via: "present" | "download" | "embedded"; bytes: number; note?: string; noteSaid?: string }> {
  const present = findBun(ctx);
  if (present) return { bun: present, via: "present", bytes: 0 };
  const log = installLog(ctx, opts);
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
    log(`bun: installed ${bun} (${bytes} bytes) from ${bunReleaseUrl()}`);
    return { bun, via: "download", bytes };
  } catch (e) {
    // GitHub unreachable or the archive is bad: fall back to the runtime inside gbrain-dock.exe.
    downloadError = errorMessage(e);
    log(`bun: download of ${bunReleaseUrl()} failed: ${downloadError}`);
  }
  const exe = opts.execPath ?? process.execPath;
  if (!isCompiledDock(exe)) throw Object.assign(new DockError("bun_install_failed", `bun download failed: ${downloadError}`, BUN_MANUAL), { said: () => m("shown.install.bunDownload", { error: downloadError }) });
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
  return { bun: link, via: "embedded", bytes: statSync(link).size, noteSaid: m("shown.install.bunEmbedded", { error: downloadError }), note: `bun download failed (${downloadError}); using the bun runtime inside gbrain-dock.exe` };
}

/** The public npm registry; config.network.npmRegistry (a mirror) goes before it. */
export const NPMJS_REGISTRY = PUBLIC_NPM_REGISTRY;

export interface RegistryProbe {
  url: string;
  ok: boolean;
  status: number | null;
  /** Why the registry did or did not pass, for the log. */
  note: string;
}

export interface RegistryPlan {
  /** Registries to try, in order: a user-set BUN_CONFIG_REGISTRY, then config.network.npmRegistry, then the public one; the ones that passed the probe come first. */
  order: string[];
  probes: RegistryProbe[];
}

const trimUrl = (url: string) => url.replace(/\/+$/, "");

/** Registry the user chose for bun (BUN_CONFIG_REGISTRY only: npm_config_* are the npx run's, see inheritedNpmEnv). */
function userSetRegistry(ctx: Ctx): string | null {
  const url = ctx.env.BUN_CONFIG_REGISTRY?.trim();
  return url ? trimUrl(url) : null;
}

/**
 * A registry passes only when it answers 2xx with the npm metadata of zod (a package gbrain needs). A proxy's 403/407,
 * a block page (HTML with status 200) or a registry that does not hold zod fail the probe.
 */
export async function probeRegistry(url: string, fetchFn: FetchFn): Promise<RegistryProbe> {
  try {
    const response = await fetchFn(`${url}/zod`, { headers: { accept: "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8" }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return { url, ok: false, status: response.status, note: `HTTP ${response.status}` };
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      return { url, ok: false, status: response.status, note: `HTTP ${response.status} but the body is not JSON (${response.headers.get("content-type") ?? "no content-type"})` };
    }
    const name = (body as { name?: unknown } | null)?.name;
    return name === "zod" ? { url, ok: true, status: response.status, note: `HTTP ${response.status}, zod metadata` } : { url, ok: false, status: response.status, note: `HTTP ${response.status} but the JSON is not the zod package metadata` };
  } catch (e) {
    // No answer: this registry is not usable from here (it is still tried last when everything else fails).
    return { url, ok: false, status: null, note: errorMessage(e) };
  }
}

/**
 * The one place that decides which registries `bun install` uses and in which order. A registry that fails the probe is
 * not dropped (a busy mirror can miss the probe's time limit) but tried after the ones that passed, so every install ends
 * with every candidate tried once before it gives up.
 */
export async function planNpmRegistries(ctx: Ctx, fetchFn: FetchFn): Promise<RegistryPlan> {
  const candidates = [...new Set([...(ctx.config.network.npmRegistry ? [trimUrl(ctx.config.network.npmRegistry)] : []), NPMJS_REGISTRY])];
  const probes = await Promise.all(candidates.map((url) => probeRegistry(url, fetchFn)));
  const ranked = [...probes.filter((probe) => probe.ok), ...probes.filter((probe) => !probe.ok)].map((probe) => probe.url);
  const user = userSetRegistry(ctx);
  return { order: [...new Set([...(user ? [user] : []), ...ranked])], probes };
}

/** Environment for `bun install -g` and for gbrain children: BUN_BE_BUN for the embedded runtime, TLS per the update settings. */
export function bunInstallEnv(ctx: Ctx, registry: string | null): Record<string, string> {
  const env = gbrainEnv(ctx, { BUN_BE_BUN: "1" });
  env.BUN_INSTALL = ctx.env.BUN_INSTALL || join(ctx.home, ".bun");
  if (registry) env.BUN_CONFIG_REGISTRY = registry;
  if (ctx.config.update.verifyTls === false || ctx.config.network.verifyTls === false) env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  return env;
}

/** Names whose values must not reach a log even though they were inherited from npm (auth tokens, passwords, certificates). */
const SECRET_NPM_NAME = /auth|token|secret|password|passwd|cert|key/i;

function ignoredNpmEnvLine(removed: Record<string, string>): string {
  const parts = Object.entries(removed).map(([name, value]) => `${name}=${SECRET_NPM_NAME.test(name) ? maskSecret(value) : value.length > 200 ? `${value.slice(0, 200)}...` : value}`);
  return `ignored ${parts.length} npm/npx variable(s) inherited from the process that started ${CLI_NAME} (they describe that npx run, not this PC): ${parts.join("; ")}`;
}

/** `bun --version`, or null when it cannot be run. BUN_BE_BUN lets a linked exe answer as bun. */
export async function realBunVersion(bun: string, env: Record<string, string>): Promise<string | null> {
  try {
    const child = spawnHidden([bun, "--version"], { env, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => child.kill(), 10_000);
    const out = await new Response(child.stdout).text();
    clearTimeout(timer);
    return (await child.exited) === 0 ? out.trim() || null : null;
  } catch {
    // A bun that cannot be started has no version to log; the install attempt itself reports the failure.
    return null;
  }
}

const INSTALL_TIMEOUT_MS = 20 * 60_000;
const LOG_TAIL_LINES = 20;
const DETAIL_TAIL_LINES = 3;

/** `bun install -g <pinnedRef>` into BUN_INSTALL; afterwards gbrain's cli.ts must exist. */
export async function installGbrainPackage(ctx: Ctx, bun: string, opts: RuntimeInstallOpts = {}): Promise<{ ok: boolean; detail: string; said?: string; cli: string | null }> {
  const present = findGbrainCli(ctx);
  if (present) return { ok: true, detail: `already installed: ${present}`, said: m("shown.install.gbrainPresent", { path: present }), cli: present };
  const log = installLog(ctx, opts);
  let ref = ctx.config.gbrain.pinnedRef;
  const source = ctx.config.gbrain.installSource;
  if (source) {
    try {
      ref = (await prepareGbrainSource(ctx, { fetch: opts.fetch, onProgress: opts.onProgress })).spec;
      log(`gbrain source ${redactText(source)} prepared: ${ref}`);
    } catch (e) {
      // The user chose this source: never fall back to GitHub behind their back.
      const detail = errorMessage(e);
      log(detail);
      return { ok: false, detail, cli: null };
    }
  }
  const removedNpmEnv = inheritedNpmEnv(ctx.env);
  if (Object.keys(removedNpmEnv).length) log(ignoredNpmEnvLine(removedNpmEnv));
  const fetchFn = await tlsFetch(ctx, opts.fetch);
  const plan = await planNpmRegistries(ctx, fetchFn);
  for (const probe of plan.probes) log(`registry probe ${probe.url}: ${probe.ok ? "usable" : "not usable"} (${probe.note})`);
  const userRegistry = userSetRegistry(ctx);
  log(`registry order: ${plan.order.join(" -> ")}${userRegistry ? ` (BUN_CONFIG_REGISTRY ${userRegistry} was set by the user, so it goes first)` : ""}`);
  const env = bunInstallEnv(ctx, plan.order[0] ?? null);
  const version = await (opts.bunVersion ?? realBunVersion)(bun, env);
  log(`bun ${bun} (${version ?? "version unknown"}), installing ${ref} into ${env.BUN_INSTALL}`);
  const spawnRun = opts.spawn ?? realSpawnRun;
  const tailOf = (run: { stdout: string; stderr: string }, lines: number) => (run.stderr || run.stdout).trim().split("\n").slice(-lines);
  const argv = [bun, "install", "-g", ref];
  const failures: string[] = [];
  let used: string | null = null;
  let attempt = 0;
  // One attempt: the TLS fallback (a certificate error runs it again without verification) is part of it.
  const tryInstall = async (registry: string, startEnv: Record<string, string>) => {
    attempt += 1;
    const started = Date.now();
    log(`attempt ${attempt}: bun install -g ${ref} from ${registry}`);
    // The newest output line of bun goes to the screen while it runs
    const onLine = (line: string) => opts.onProgress?.({ phase: redactText(`gbrain: bun install (registry ${registry})`), pct: null, bytes: 0, total: null, line: redactText(line) });
    const result = await execWithTlsFallback(spawnRun, argv, { env: startEnv, timeoutMs: INSTALL_TIMEOUT_MS, onLine }, `bun install -g gbrain (${registry})`);
    log(`attempt ${attempt}: exit ${result.run.exitCode} after ${Math.round((Date.now() - started) / 1000)}s`);
    if (result.run.exitCode !== 0) for (const line of tailOf(result.run, LOG_TAIL_LINES)) log(`  | ${line}`);
    return result;
  };
  for (const registry of plan.order) {
    opts.onProgress?.({ phase: redactText(`gbrain: bun install -g ${ref} (registry ${registry})`), pct: null, bytes: 0, total: null, line: `bun install -g ${ref}` });
    let { run, env: runEnv } = await tryInstall(registry, bunInstallEnv(ctx, registry));
    // A slow registry makes bun give up on some package metadata ("failed to resolve"); what it did fetch is cached, so
    // one more run against the same registry usually completes.
    if (run.exitCode !== 0 && /failed to resolve/.test(`${run.stderr} ${run.stdout}`)) {
      opts.onProgress?.({ phase: redactText(`gbrain: retrying from ${registry} (${tailOf(run, DETAIL_TAIL_LINES).join(" | ")})`), pct: null, bytes: 0, total: null });
      ({ run, env: runEnv } = await tryInstall(registry, runEnv));
    }
    if (run.exitCode === 0) {
      used = registry;
      break;
    }
    failures.push(`${registry} (exit ${run.exitCode}: ${tailOf(run, DETAIL_TAIL_LINES).join(" | ")})`);
    if (registry !== plan.order[plan.order.length - 1]) opts.onProgress?.({ phase: redactText(`gbrain: ${registry} failed, trying the next registry`), pct: null, bytes: 0, total: null });
  }
  if (!used) {
    const detail = `bun install failed; tried ${plan.order.length} registr${plan.order.length === 1 ? "y" : "ies"}: ${failures.join("; ")}`;
    log(detail);
    return { ok: false, detail, said: m("shown.install.gbrainFailed", { count: plan.order.length, failures: failures.join("; ") }), cli: null };
  }
  const cli = findGbrainCli({ ...ctx, env: { ...ctx.env, BUN_INSTALL: env.BUN_INSTALL } });
  if (!cli) {
    const detail = `bun install finished but gbrain's src/cli.ts is not under ${env.BUN_INSTALL}`;
    log(detail);
    return { ok: false, detail, said: m("shown.install.gbrainNoCli", { folder: env.BUN_INSTALL ?? "" }), cli: null };
  }
  if (cli !== findGbrainCli(ctx)) saveConfigValues(ctx, [[["paths", "gbrainCli"], cli]]);
  markGbrainInstalledByDock(ctx);
  log(`installed ${ref} from ${used}: ${cli}`);
  opts.onProgress?.({ phase: "gbrain: installed", pct: 100, bytes: 0, total: null });
  return { ok: true, detail: `installed ${ref} from ${used}`, cli };
}
