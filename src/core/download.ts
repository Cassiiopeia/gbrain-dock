// Resumable HTTP downloads for the installers (bun, Ollama, Ollama model blobs) and the small helpers they share:
// TLS options from the update settings, sha256 sums files, zip extraction and config.json patches.

import { writeDockConfig } from "./config-write.ts";
import { fixedSetting } from "./custom-setup.ts";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { configPath } from "./config.ts";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { redactText } from "./redact.ts";
import { fetchSetup } from "./feed.ts";
import { withTlsFallback } from "./tls.ts";
import { detectIndent, readJsonObject, readText, setPointer } from "./fsutil.ts";
import { VERSION } from "../version.ts";
import { spawnHidden } from "./hidden-process.ts";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface InstallProgress {
  phase: string;
  pct: number | null;
  bytes: number;
  total: number | null;
  /** What happens right now in the person's terms: the newest real output line, or the path being written. */
  line?: string;
}

export type ProgressFn = (progress: InstallProgress) => void;

/** Runs a program and returns its exit code and output (injectable so tests never spawn tar or PowerShell). */
export type SpawnRun = (cmd: string[], opts?: { env?: Record<string, string>; cwd?: string; timeoutMs?: number; onLine?: (line: string) => void }) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

export const realSpawnRun: SpawnRun = async (cmd, opts = {}) => {
  const child = spawnHidden(cmd, { env: opts.env, cwd: opts.cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = opts.timeoutMs ? setTimeout(() => child.kill(), opts.timeoutMs) : null;
  const [stdout, stderr] = await Promise.all([readStreamLines(child.stdout, opts.onLine), readStreamLines(child.stderr, opts.onLine)]);
  const exitCode = await child.exited;
  if (timer) clearTimeout(timer);
  return { exitCode, stdout, stderr };
};

/** Reads a whole stream; each finished line (also \r-redrawn progress lines) goes to onLine while the program still runs. */
async function readStreamLines(stream: ReadableStream<Uint8Array>, onLine?: (line: string) => void): Promise<string> {
  const decoder = new TextDecoder();
  let all = "";
  let pending = "";
  for await (const chunk of stream) {
    const text = decoder.decode(chunk, { stream: true });
    all += text;
    if (!onLine) continue;
    pending += text;
    const parts = pending.split(/\r\n|\n|\r/);
    pending = parts.pop() ?? "";
    for (const line of parts) if (line.trim()) onLine(line.trim());
  }
  all += decoder.decode();
  if (onLine && pending.trim()) onLine(pending.trim());
  return all;
}

/** Downloads in progress live next to gbrain-dock's own install so a retry finds the .part. */
export function downloadDir(ctx: Ctx): string {
  return join(ctx.installDir, "downloads");
}

/**
 * fetch with the TLS settings self-update uses (config.paths.caFile, config.update.verifyTls). A certificate failure
 * is retried once without verification (company TLS interception), so verifyTls=false is no longer needed.
 */
export async function tlsFetch(ctx: Ctx, fetchImpl?: FetchFn): Promise<FetchFn> {
  if (fetchImpl) return fetchImpl;
  const { tls } = await fetchSetup(ctx, "https://localhost/");
  const withAgent = (input: string | URL | Request, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (!headers.has("User-Agent")) headers.set("User-Agent", `gbrain-dock/${VERSION}`);
    return fetch(input, { ...init, headers });
  };
  return withTlsFallback(withAgent, tls);
}

export async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}

/** The hex digest for `fileName` in a sha256sum / SHASUMS256 text ("<hex>  [./]name" lines), or null. */
export function findSha256(sums: string, fileName: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(?:\.\/)?(.+?)\s*$/.exec(line.trim());
    if (match && match[2] === fileName) return match[1]!.toLowerCase();
  }
  return null;
}

/** Fetch a small text (a sums file); null when it is missing or unreachable. */
export async function fetchText(fetchFn: FetchFn, url: string, timeoutMs = 30_000): Promise<string | null> {
  try {
    const response = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok ? await response.text() : null;
  } catch {
    // An unreachable sums file means "no sums offered"; the caller decides whether that is fatal.
    return null;
  }
}

export interface DownloadOptions {
  fetch: FetchFn;
  onProgress?: ProgressFn;
  phase?: string;
  /** Expected sha256 (hex); on mismatch the file and its .part are removed. */
  sha256?: string | null;
  /** Idle timeout per request. */
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/** Interrupted attempts resumed in one downloadFile call while each one adds bytes to the .part. */
const RESUME_ATTEMPTS = 5;

/**
 * GET url into dest through dest + ".part". A .part left by an earlier attempt is resumed with an HTTP Range request;
 * a server that ignores Range (200) restarts it. The .part is kept on failure so the next attempt resumes.
 */
export async function downloadFile(url: string, dest: string, opts: DownloadOptions & { retryDelayMs?: number }): Promise<{ bytes: number; resumedFrom: number }> {
  const part = `${dest}.part`;
  const sizeOf = () => (existsSync(part) ? statSync(part).size : 0);
  const firstOffset = sizeOf();
  for (let attempt = 1; ; attempt++) {
    const before = sizeOf();
    try {
      const result = await downloadOnce(url, dest, opts);
      return { ...result, resumedFrom: Math.min(result.resumedFrom, firstOffset) };
    } catch (e) {
      // Only a cut that added bytes is resumed here; anything else (and the last attempt) goes to the caller.
      const interrupted = e instanceof DockError && e.code === "download_interrupted";
      if (!interrupted || attempt >= RESUME_ATTEMPTS || sizeOf() <= before) throw e;
      opts.onProgress?.({ phase: `${opts.phase ?? "download"}: resuming at ${sizeOf()} bytes (${errorMessage(e)})`, pct: null, bytes: sizeOf(), total: null });
      await Bun.sleep(opts.retryDelayMs ?? 2000);
    }
  }
}

async function downloadOnce(url: string, dest: string, opts: DownloadOptions): Promise<{ bytes: number; resumedFrom: number }> {
  const part = `${dest}.part`;
  mkdirSync(dirname(dest), { recursive: true });
  const phase = opts.phase ?? "download";
  let offset = existsSync(part) ? statSync(part).size : 0;
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (offset > 0) headers.Range = `bytes=${offset}-`;
  let response: Response;
  try {
    response = await opts.fetch(url, { headers, redirect: "follow" });
  } catch (e) {
    // fetch rejects only before an HTTP answer (DNS, connect, TLS).
    throw new DockError("download_unreachable", redactText(`cannot reach ${url}: ${errorMessage(e)}`), "check the network; behind a TLS-inspecting proxy set the network's CA with paths.caFile");
  }
  if (response.status === 416 && offset > 0) {
    // The .part already holds the whole file.
    await response.body?.cancel();
  } else {
    if (!response.ok || !response.body) throw new DockError("download_failed", redactText(`GET ${url} answered ${response.status}`));
    if (response.status !== 206) offset = 0;
    const length = Number(response.headers.get("content-length") ?? NaN);
    const total = Number.isFinite(length) ? offset + length : null;
    const fd = openSync(part, offset > 0 ? "a" : "w");
    let bytes = offset;
    let lastReport = 0;
    const report = () => opts.onProgress?.({ phase, pct: total ? Math.min(100, Math.floor((bytes / total) * 100)) : null, bytes, total, line: redactText(`${url} to ${dest}`) });
    const reader = response.body.getReader();
    try {
      for (;;) {
        const timer = opts.timeoutMs ? setTimeout(() => void reader.cancel(new Error(`no data for ${opts.timeoutMs} ms`)), opts.timeoutMs) : null;
        const { done, value } = await reader.read().finally(() => timer && clearTimeout(timer));
        if (done) break;
        writeSync(fd, value);
        bytes += value.byteLength;
        if (bytes - lastReport >= 4 * 1024 * 1024) {
          lastReport = bytes;
          report();
        }
      }
    } catch (e) {
      // The .part stays for a resumed attempt.
      throw new DockError("download_interrupted", redactText(`download of ${url} stopped at ${bytes} bytes: ${errorMessage(e)}`), "run the install again to resume");
    } finally {
      closeSync(fd);
    }
    report();
    if (total !== null && bytes !== total) throw new DockError("download_interrupted", redactText(`download of ${url} ended at ${bytes} of ${total} bytes`), "run the install again to resume");
  }
  const size = statSync(part).size;
  if (opts.sha256) {
    opts.onProgress?.({ phase: `${phase}: verify`, pct: null, bytes: size, total: size });
    const actual = await fileSha256(part);
    if (actual !== opts.sha256.toLowerCase()) {
      rmSync(part, { force: true });
      throw new DockError("sha256_mismatch", redactText(`${url} has sha256 ${actual}, expected ${opts.sha256}`));
    }
  }
  rmSync(dest, { force: true });
  renameSync(part, dest);
  return { bytes: size, resumedFrom: offset };
}

/** Extract a zip with Windows' tar.exe (bsdtar, Windows 10 1803+), else PowerShell Expand-Archive. */
export async function extractZip(zip: string, target: string, run: SpawnRun = realSpawnRun, env: Record<string, string | undefined> = process.env): Promise<void> {
  mkdirSync(target, { recursive: true });
  if (process.platform !== "win32") return extractUnix(zip, target, run);
  const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? "C:\\Windows";
  const tar = `${systemRoot}\\System32\\tar.exe`;
  const first = await run([tar, "-xf", zip, "-C", target], { timeoutMs: 30 * 60_000 }).catch((e: unknown) => ({ exitCode: -1, stdout: "", stderr: errorMessage(e) }));
  if (first.exitCode === 0) return;
  const quote = (path: string) => `'${path.replace(/'/g, "''")}'`;
  const second = await run(
    [`${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, "-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath ${quote(zip)} -DestinationPath ${quote(target)} -Force`],
    { timeoutMs: 30 * 60_000 },
  ).catch((e: unknown) => ({ exitCode: -1, stdout: "", stderr: errorMessage(e) }));
  if (second.exitCode !== 0) {
    throw new DockError("extract_failed", `cannot extract ${zip}: tar: ${first.stderr.trim().split("\n").pop() ?? first.exitCode}; Expand-Archive: ${second.stderr.trim().split("\n").pop() ?? second.exitCode}`);
  }
}

/** macOS and Linux: unzip for .zip, tar for .tgz/.tar.gz; macOS falls back to ditto (always present). */
async function extractUnix(archive: string, target: string, run: SpawnRun): Promise<void> {
  const isTar = /\.(tgz|tar\.gz)$/i.test(archive);
  const attempts = isTar ? [["tar", "-xzf", archive, "-C", target]] : [["unzip", "-o", "-q", archive, "-d", target], ...(process.platform === "darwin" ? [["ditto", "-x", "-k", archive, target]] : [])];
  const errors: string[] = [];
  for (const argv of attempts) {
    const result = await run(argv, { timeoutMs: 30 * 60_000 }).catch((e: unknown) => ({ exitCode: -1, stdout: "", stderr: errorMessage(e) }));
    if (result.exitCode === 0) return;
    errors.push(`${argv[0]}: ${result.stderr.trim().split("\n").pop() ?? result.exitCode}`);
  }
  throw new DockError("extract_failed", `cannot extract ${archive}: ${errors.join("; ")}`);
}

/** Write values into ~/.gbrain-dock/config.json (keeping its other keys) and into ctx.config. */
export function saveConfigValues(ctx: Ctx, values: [string[], unknown][]): void {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  if (read.state === "invalid") throw new DockError("config_invalid", `${file} is invalid: ${read.error}`, `fix or delete ${file}`);
  const base: Record<string, unknown> = read.state === "ok" ? read.value : { capture: { maskSecrets: ctx.config.capture.maskSecrets } };
  for (const [path, value] of values) {
    // The program's own finds (paths, fallbacks) never replace a value custom setup fixed
    if (fixedSetting(ctx.stateDir, path.join("."))) continue;
    setPointer(base, path, value);
    setPointer(ctx.config as unknown as Record<string, unknown>, path, value);
  }
  writeDockConfig(ctx, base, { indent: detectIndent(readText(file)) });
}
