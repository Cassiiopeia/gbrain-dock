// Automatic Ollama provisioning for setup: installs the Windows zip from GitHub Releases into
// %LOCALAPPDATA%\Programs\Ollama (no admin rights) and puts the embedding model in place, through Ollama's
// /api/pull or, when Ollama cannot reach its registry, by fetching the manifest and blobs from registry.ollama.ai.
// An Ollama that already answers or is installed elsewhere is used as is.

import { m } from "./i18n.ts";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { findOllamaExe } from "../commands/setup-brain.ts";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { downloadDir, downloadFile, extractZip, fetchText, findSha256, realSpawnRun, saveConfigValues, tlsFetch, type FetchFn, type ProgressFn, type SpawnRun } from "./download.ts";
import { hostPlatform, type Platform } from "./platform.ts";
import { errorMessage } from "./errors.ts";
import { hasOllamaModel, probeOllama } from "../serve/probes.ts";

export interface InstallOpts {
  onProgress?: ProgressFn;
  /** Replaces fetch for every request (tests); the default applies the update TLS settings. */
  fetch?: FetchFn;
  spawn?: SpawnRun;
  /** Probe timeout of the local Ollama. */
  probeTimeoutMs?: number;
  /** An ollama pull with no new bytes for this long is given up for the registry download (default 90 s). */
  pullStallMs?: number;
  /** A chat model picked on the AI screen: failures a second download route cannot fix are reported as they are. */
  isChatModel?: boolean;
}

export interface OllamaInstallResult {
  exe: string;
  installed: boolean;
  skippedReason?: string;
}

export interface ModelInstallResult {
  model: string;
  via: "present" | "pull" | "registry";
  bytes: number;
}

export const OLLAMA_REGISTRY = "https://registry.ollama.ai";

export function ollamaInstallDir(ctx: Ctx, platform: Platform = hostPlatform): string {
  return platform.ollamaDir(ctx);
}

/** The Ollama binary in the install folder: directly in it, or one level down (archives differ in layout). */
function findExtractedOllama(dir: string, platform: Platform): string | null {
  const direct = platform.path.join(dir, platform.ollamaExe);
  if (existsSync(direct)) return direct;
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    for (const nested of [platform.path.join(dir, name, platform.ollamaExe), platform.path.join(dir, name, "bin", platform.ollamaExe)]) if (existsSync(nested)) return nested;
  }
  return null;
}

/** True when the Ollama in the install folder is the archive gbrain-dock extracted, not one the user installed (Platform.ollamaOwnedByDock). Uninstall deletes only an Ollama gbrain-dock owns. */
export function isOllamaOwnedByDock(ctx: Ctx, platform: Platform = hostPlatform, exists: (path: string) => boolean = existsSync): boolean {
  return platform.ollamaOwnedByDock(ctx, exists);
}

export function ollamaManualText(ctx: Ctx, platform: Platform = hostPlatform): string {
  if (!platform.isWindows) {
    return `Download ${ctx.config.ollama.releaseUrl}, extract it into ${ollamaInstallDir(ctx, platform)}, then run gbrain-dock config --set ollama.manage=true --apply (gbrain-dock serve then starts it), or install Ollama from https://ollama.com and start it yourself`;
  }
  return (
    `Download ${ctx.config.ollama.releaseUrl}, extract it into %LOCALAPPDATA%\\Programs\\Ollama, ` +
    `then run gbrain-dock config --set ollama.manage=true --apply (gbrain-dock serve then starts it), or start "%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe" serve yourself`
  );
}

export function modelManualText(ctx: Ctx): string {
  const { name, tag } = parseModelName(ctx.config.ollama.embeddingModel);
  const models = ollamaModelsDir(ctx);
  return (
    `run ollama pull ${ctx.config.ollama.embeddingModel} once Ollama runs. If registry access is blocked, copy the manifest and blobs of ` +
    `registry.ollama.ai library/${name}:${tag} into ${join(models, "manifests", "registry.ollama.ai", "library", name, tag)} and ${join(models, "blobs")}`
  );
}

/**
 * Make sure an Ollama is available: one that answers config.ollama.url or one installed on this PC is used as is;
 * otherwise the release zip is downloaded (resumable), checked against the release's sha256sum.txt when offered,
 * and extracted. config.json then gets paths.ollama and ollama.manage=true so `gbrain-dock serve` starts it.
 */
export async function installOllama(ctx: Ctx, opts: InstallOpts = {}): Promise<OllamaInstallResult> {
  const probe = await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: opts.fetch, timeoutMs: opts.probeTimeoutMs });
  const found = findOllamaExe(ctx);
  if (probe.reachable) return { exe: found ?? "", installed: false, skippedReason: `an Ollama answers ${ctx.config.ollama.url}` };
  if (ctx.config.ollama.remote) {
    throw new DockError("ollama_unreachable", `the remote Ollama at ${ctx.config.ollama.url} does not answer`, "start Ollama on that computer (OLLAMA_HOST=0.0.0.0), or set ollama.url to an address that answers");
  }
  if (found) {
    if (!ctx.config.ollama.manage || ctx.config.paths.ollama !== found) saveConfigValues(ctx, [[["paths", "ollama"], found], [["ollama", "manage"], true]]);
    return { exe: found, installed: false, skippedReason: `installed at ${found}; gbrain-dock serve starts it` };
  }

  const fetchFn = await tlsFetch(ctx, opts.fetch);
  const url = ctx.config.ollama.releaseUrl;
  const fileName = basename(new URL(url).pathname) || "ollama-windows-amd64.zip";
  const sumsUrl = url.replace(/[^/]+$/, "sha256sum.txt");
  opts.onProgress?.({ phase: "ollama: checksums", pct: null, bytes: 0, total: null });
  const sums = await fetchText(fetchFn, sumsUrl);
  const sha256 = sums ? findSha256(sums, fileName) : null;
  const zip = join(downloadDir(ctx), fileName);
  await downloadFile(url, zip, { fetch: fetchFn, onProgress: opts.onProgress, phase: "ollama: download", sha256, timeoutMs: 120_000 });

  const target = ollamaInstallDir(ctx);
  opts.onProgress?.({ phase: "ollama: extract", pct: null, bytes: statSync(zip).size, total: null });
  await extractZip(zip, target, opts.spawn ?? realSpawnRun, ctx.env);
  const exe = findExtractedOllama(target, hostPlatform);
  if (!exe) throw new DockError("ollama_install_failed", `${fileName} was extracted into ${target} but has no ${hostPlatform.ollamaExe}`);
  if (!hostPlatform.isWindows) chmodSync(exe, 0o755);
  rmSync(zip, { force: true });
  saveConfigValues(ctx, [[["paths", "ollama"], exe], [["ollama", "manage"], true]]);
  opts.onProgress?.({ phase: "ollama: installed", pct: 100, bytes: 0, total: null });
  return { exe, installed: true };
}

/** "embeddinggemma" -> library/embeddinggemma:latest; "user/model:tag" keeps its namespace. */
export function parseModelName(model: string): { namespace: string; name: string; tag: string } {
  const [path, tag] = model.includes(":") ? [model.slice(0, model.lastIndexOf(":")), model.slice(model.lastIndexOf(":") + 1)] : [model, "latest"];
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? { namespace: path.slice(0, slash), name: path.slice(slash + 1), tag: tag || "latest" } : { namespace: "library", name: path, tag: tag || "latest" };
}

/** Models folder the Ollama gbrain-dock starts uses: config.ollama.modelsDir, else OLLAMA_MODELS, else ~/.ollama/models. */
export function ollamaModelsDir(ctx: Ctx): string {
  return ctx.config.ollama.modelsDir ?? ctx.env.OLLAMA_MODELS ?? join(ctx.isolated ? ctx.home : ctx.env.USERPROFILE || homedir(), ".ollama", "models");
}

export function manifestPath(modelsDir: string, model: string): string {
  const { namespace, name, tag } = parseModelName(model);
  return join(modelsDir, "manifests", "registry.ollama.ai", ...namespace.split("/"), name, tag);
}

export function blobPath(modelsDir: string, digest: string): string {
  return join(modelsDir, "blobs", digest.replace(":", "-"));
}

/** Pull through the running Ollama; resolves true on "success", false on any failure (reported through onProgress). */
async function pullViaApi(ctx: Ctx, fetchFn: FetchFn, model: string, onProgress?: ProgressFn, stallMs = 90_000): Promise<{ ok: boolean; bytes: number; error: string | null }> {
  // Ollama keeps retrying a blocked download (TLS interception) without new bytes: give up on it after stallMs.
  const abort = new AbortController();
  let isStalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      isStalled = true;
      abort.abort();
    }, stallMs);
  };
  armStall();
  let response: Response;
  try {
    response = await fetchFn(`${ctx.config.ollama.url.replace(/\/+$/, "")}/api/pull`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
      signal: abort.signal,
    });
  } catch (e) {
    // No answer from the local Ollama: the registry fallback does not need it.
    if (stallTimer) clearTimeout(stallTimer);
    return { ok: false, bytes: 0, error: isStalled ? m("shown.pull.stalled", { seconds: Math.round(stallMs / 1000) }) : errorMessage(e) };
  }
  if (!response.ok || !response.body) return { ok: false, bytes: 0, error: m("shown.pull.answeredStatus", { status: response.status }) };
  const totals = new Map<string, { total: number; completed: number }>();
  const decoder = new TextDecoder();
  let pending = "";
  let isSuccess = false;
  let error: string | null = null;
  let lastBytes = 0;
  const handle = (line: string) => {
    if (!line.trim()) return;
    let event: { status?: string; digest?: string; total?: number; completed?: number; error?: string };
    try {
      event = JSON.parse(line);
    } catch {
      // A line that is not JSON carries no progress; skip it.
      return;
    }
    if (event.error) error = event.error;
    if (event.status === "success") isSuccess = true;
    if (event.digest && typeof event.total === "number") totals.set(event.digest, { total: event.total, completed: event.completed ?? 0 });
    const total = [...totals.values()].reduce((sum, layer) => sum + layer.total, 0);
    const bytes = [...totals.values()].reduce((sum, layer) => sum + layer.completed, 0);
    if (bytes > lastBytes || isSuccess) {
      lastBytes = bytes;
      armStall();
    }
    onProgress?.({ phase: `model: ${event.status ?? "pull"}`, pct: total ? Math.min(100, Math.floor((bytes / total) * 100)) : null, bytes, total: total || null });
  };
  try {
    for await (const chunk of response.body) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      lines.forEach(handle);
    }
    handle(pending);
  } catch (e) {
    // The stream broke or stalled: the pull did not finish, so the registry fallback takes over.
    error = isStalled ? m("shown.pull.stalled", { seconds: Math.round(stallMs / 1000) }) : errorMessage(e);
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
  }
  const bytes = [...totals.values()].reduce((sum, layer) => sum + layer.total, 0);
  return { ok: isSuccess && !error, bytes, error };
}

interface RegistryManifest {
  config?: { digest: string; size: number };
  layers?: { digest: string; size: number }[];
}

/** Fetch the manifest and blobs from registry.ollama.ai and lay them out the way Ollama stores a pulled model. */
async function pullViaRegistry(ctx: Ctx, fetchFn: FetchFn, model: string, onProgress?: ProgressFn): Promise<number> {
  const { namespace, name, tag } = parseModelName(model);
  const base = `${OLLAMA_REGISTRY}/v2/${namespace}/${name}`;
  const accept = "application/vnd.docker.distribution.manifest.v2+json";
  let response: Response;
  try {
    response = await fetchFn(`${base}/manifests/${tag}`, { headers: { Accept: accept } });
  } catch (e) {
    // Nothing answered: no way to get the model without the user.
    throw new DockError("registry_unreachable", m("shown.pull.cannotReach", { url: OLLAMA_REGISTRY, error: errorMessage(e) }));
  }
  if (!response.ok) throw new DockError("registry_failed", m("shown.pull.answeredStatus", { url: `${base}/manifests/${tag}`, status: response.status }));
  const manifestText = await response.text();
  let manifest: RegistryManifest;
  try {
    manifest = JSON.parse(manifestText) as RegistryManifest;
  } catch {
    // A non-JSON manifest cannot be placed.
    throw new DockError("registry_failed", m("shown.pull.notJson", { model }));
  }
  const blobs = [...(manifest.layers ?? []), ...(manifest.config ? [manifest.config] : [])];
  if (!blobs.length || blobs.some((blob) => !/^sha256:[0-9a-f]{64}$/.test(blob.digest))) throw new DockError("registry_failed", m("shown.pull.noBlobs", { model }));
  const modelsDir = ollamaModelsDir(ctx);
  const total = blobs.reduce((sum, blob) => sum + (blob.size || 0), 0);
  let done = 0;
  for (const blob of blobs) {
    const dest = blobPath(modelsDir, blob.digest);
    if (!existsSync(dest) || statSync(dest).size !== blob.size) {
      await downloadFile(`${base}/blobs/${blob.digest}`, dest, {
        fetch: fetchFn,
        sha256: blob.digest.slice("sha256:".length),
        timeoutMs: 120_000,
        onProgress: (p) => onProgress?.({ phase: "model: registry download", pct: total ? Math.min(100, Math.floor(((done + p.bytes) / total) * 100)) : null, bytes: done + p.bytes, total }),
      });
    }
    done += blob.size || 0;
  }
  const manifestFile = manifestPath(modelsDir, model);
  mkdirSync(join(manifestFile, ".."), { recursive: true });
  writeFileSync(manifestFile, manifestText);
  for (const blob of blobs) removePartials(blobPath(modelsDir, blob.digest));
  return total;
}

/**
 * A given-up `ollama pull` leaves <blob>-partial (preallocated to the full size, 600 MB for the default model) and
 * <blob>-partial-N next to the blob the registry download put in place: remove them so the model is not stored twice.
 */
export function removePartials(blobFile: string): void {
  const prefix = `${basename(blobFile)}-partial`;
  let names: string[];
  try {
    names = readdirSync(dirname(blobFile));
  } catch {
    // No blobs folder: nothing was left behind.
    return;
  }
  for (const name of names) if (name.startsWith(prefix)) rmSync(join(dirname(blobFile), name), { force: true });
}

/** Wrong name, full disk or a stopped Ollama: the registry download would only hide them behind a second error. */
async function throwPullFailure(ctx: Ctx, model: string, error: string | null, opts: InstallOpts): Promise<void> {
  if (/no space left|not enough space|disk full/i.test(error ?? "")) throw new DockError("disk_full", m("ollama-install.diskFull", { model }));
  if (/file does not exist|model .*not found/i.test(error ?? "")) throw new DockError("model_not_found", m("ollama-install.notFound", { model }));
  const after = await probeOllama(ctx.config.ollama.url, model, { fetch: opts.fetch, timeoutMs: opts.probeTimeoutMs ?? 5000 });
  if (!after.reachable) throw new DockError("ollama_lost", m("ollama-install.lost", { url: ctx.config.ollama.url }));
}

/**
 * Put config.ollama.embeddingModel in place: present already, else POST /api/pull on the running Ollama, else (Ollama
 * down, or its pull failed, e.g. intranet) the registry download into the models folder, confirmed with /api/tags
 * when an Ollama answers.
 */
export async function installModel(ctx: Ctx, opts: InstallOpts = {}): Promise<ModelInstallResult> {
  const model = ctx.config.ollama.embeddingModel;
  const probe = await probeOllama(ctx.config.ollama.url, model, { fetch: opts.fetch, timeoutMs: opts.probeTimeoutMs });
  if (probe.model) return { model, via: "present", bytes: 0 };
  if (!probe.reachable && !ctx.config.ollama.remote && existsSync(manifestPath(ollamaModelsDir(ctx), model))) return { model, via: "present", bytes: 0 };
  const fetchFn = await tlsFetch(ctx, opts.fetch);
  let pullError: string | null = null;
  if (probe.reachable) {
    const pulled = await pullViaApi(ctx, opts.fetch ?? fetch, model, opts.onProgress, opts.pullStallMs);
    if (pulled.ok) return { model, via: "pull", bytes: pulled.bytes };
    pullError = pulled.error;
    if (opts.isChatModel) await throwPullFailure(ctx, model, pulled.error, opts);
  }
  if (ctx.config.ollama.remote) {
    // The models folder belongs to the other computer: only its own ollama pull can place the model.
    throw new DockError("model_install_failed", `${m("shown.pull.notOnRemote", { model, url: ctx.config.ollama.url })}${pullError ? ` (ollama pull: ${pullError})` : ""}`, `run ollama pull ${model} on that computer`);
  }
  let bytes: number;
  try {
    bytes = await pullViaRegistry(ctx, fetchFn, model, opts.onProgress);
  } catch (e) {
    // Report both routes so the user sees why the automatic install gave up.
    throw new DockError(e instanceof DockError ? e.code : "model_install_failed", `${errorMessage(e)}${pullError ? ` (ollama pull: ${pullError})` : ""}`, modelManualText(ctx));
  }
  if (probe.reachable) {
    const after = await probeOllama(ctx.config.ollama.url, model, { fetch: opts.fetch, timeoutMs: opts.probeTimeoutMs ?? 5000 });
    if (!hasOllamaModel(after.models, model)) {
      // A chat model: what Ollama itself said is the useful part, not where the second route put its copy.
      if (opts.isChatModel && pullError) throw new DockError("model_install_failed", m("ollama-install.pullFailed", { model, error: pullError }));
      throw new DockError("model_not_listed", m("shown.pull.notListed", { model, dir: ollamaModelsDir(ctx) }), "the running Ollama may use another models folder (OLLAMA_MODELS); restart it or set ollama.modelsDir");
    }
  }
  return { model, via: "registry", bytes };
}
