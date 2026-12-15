// Ollama, model, bun and gbrain installers against fake fetch and spawn: no network, no real Ollama.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ollamaReleaseUrl } from "../src/core/endpoints.ts";
import { downloadFile, findSha256, type FetchFn, type SpawnRun } from "../src/core/download.ts";
import { blobPath, installModel, installOllama, manifestPath, ollamaInstallDir, ollamaModelsDir, parseModelName } from "../src/core/ollama-install.ts";
import { bunAssetName, bunReleaseUrl, embeddedBunPath, installBun, installGbrainPackage, planNpmRegistries } from "../src/core/runtime-install.ts";
import { probeOllama } from "../src/serve/probes.ts";
import { fakeFetch, jsonResponse, tempCtx } from "./engine-helpers.ts";

const sha = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const bytes = (text: string) => new TextEncoder().encode(text);

/** Serves a body with Range support and records the Range headers it saw. */
function rangeServer(body: Uint8Array, ranges: (string | null)[] = []) {
  return (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("range");
    ranges.push(range);
    const match = range ? /bytes=(\d+)-/.exec(range) : null;
    if (match) {
      const from = Number(match[1]);
      if (from >= body.length) return new Response(null, { status: 416 });
      const part = body.slice(from);
      return new Response(part as BodyInit, { status: 206, headers: { "content-length": String(part.length) } });
    }
    return new Response(body as BodyInit, { status: 200, headers: { "content-length": String(body.length) } });
  };
}

/** Stands in for tar, unzip and ditto: "extracts" by writing the given files into the -C or -d folder. */
function fakeExtract(files: string[], calls: string[][] = []): SpawnRun {
  return async (cmd) => {
    calls.push(cmd);
    // tar -C <dir> (Windows, .tgz), unzip -d <dir>, ditto -x -k <zip> <dir>
    const flag = cmd.includes("-C") ? cmd.indexOf("-C") : cmd.indexOf("-d");
    const target = flag >= 0 ? cmd[flag + 1]! : cmd[cmd.length - 1]!;
    for (const file of files) {
      mkdirSync(join(target, file, ".."), { recursive: true });
      writeFileSync(join(target, file), "exe");
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
}

// The archive and binary of this computer's OS: ollama-windows-amd64.zip + ollama.exe, ollama-darwin.tgz + ollama
const OLLAMA_ZIP = ollamaReleaseUrl();
const OLLAMA_ARCHIVE_NAME = basename(new URL(OLLAMA_ZIP).pathname);
const OLLAMA_EXE_NAME = process.platform === "win32" ? "ollama.exe" : "ollama";
const OLLAMA_SUMS = "https://github.com/ollama/ollama/releases/latest/download/sha256sum.txt";

describe("downloadFile", () => {
  test("resumes a .part with a Range request and verifies the sha256", async () => {
    const ctx = tempCtx();
    const body = bytes("0123456789abcdefghij");
    const dest = join(ctx.home, "dl", "file.bin");
    mkdirSync(join(ctx.home, "dl"), { recursive: true });
    writeFileSync(`${dest}.part`, body.slice(0, 8));
    const ranges: (string | null)[] = [];
    const result = await downloadFile("https://x/file.bin", dest, { fetch: fakeFetch({ "https://x/": rangeServer(body, ranges) }), sha256: sha(body) });
    expect(ranges).toEqual(["bytes=8-"]);
    expect(result).toEqual({ bytes: 20, resumedFrom: 8 });
    expect(readFileSync(dest, "utf8")).toBe("0123456789abcdefghij");
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  test("a digest mismatch is rejected and leaves no file", async () => {
    const ctx = tempCtx();
    const dest = join(ctx.home, "file.bin");
    const fetch = fakeFetch({ "https://x/": rangeServer(bytes("payload")) });
    await expect(downloadFile("https://x/file.bin", dest, { fetch, sha256: "0".repeat(64) })).rejects.toThrow("sha256");
    expect(existsSync(dest) || existsSync(`${dest}.part`)).toBe(false);
  });

  test("an interrupted transfer keeps the .part for the next attempt", async () => {
    const ctx = tempCtx();
    const dest = join(ctx.home, "file.bin");
    const fetch: FetchFn = async () => new Response(bytes("short"), { status: 200, headers: { "content-length": "100" } });
    await expect(downloadFile("https://x/file.bin", dest, { fetch })).rejects.toThrow("ended at 5 of 100");
    expect(readFileSync(`${dest}.part`, "utf8")).toBe("short");
  });

  test("findSha256 reads sha256sum.txt and SHASUMS256.txt lines", () => {
    const hex = "a".repeat(64);
    expect(findSha256(`${hex}  ./ollama-windows-amd64.zip\n${"b".repeat(64)}  ./other.zip`, "ollama-windows-amd64.zip")).toBe(hex);
    expect(findSha256(`${hex}  bun-windows-x64.zip`, "bun-windows-x64.zip")).toBe(hex);
    expect(findSha256(`${hex}  bun-windows-x64-baseline.zip`, "bun-windows-x64.zip")).toBeNull();
  });
});

describe("installOllama", () => {
  test("skips when an Ollama answers the configured URL", async () => {
    const ctx = tempCtx();
    const fetch = fakeFetch({ "http://127.0.0.1:11434/api/tags": () => jsonResponse({ models: [] }) });
    const result = await installOllama(ctx, { fetch, spawn: fakeExtract([]) });
    expect(result.installed).toBe(false);
    expect(result.skippedReason).toContain("answers");
  });

  test("another program on the Ollama URL is not taken for Ollama: the installed Ollama is used (gbrain-dock serve moves its port)", async () => {
    for (const answer of [() => new Response("other program"), () => new Response("not found", { status: 404 }), () => jsonResponse({ ok: true })]) {
      const ctx = tempCtx();
      const fetch = fakeFetch({ "http://127.0.0.1:11434/api/tags": answer });
      expect((await probeOllama(ctx.config.ollama.url, "embeddinggemma", { fetch })).reachable).toBe(false);
      const exe = join(ctx.home, "tools", "ollama.exe");
      mkdirSync(join(ctx.home, "tools"), { recursive: true });
      writeFileSync(exe, "exe");
      ctx.config.paths.ollama = exe;
      const result = await installOllama(ctx, { fetch, spawn: fakeExtract([]) });
      expect(result).toMatchObject({ exe, installed: false });
      expect(result.skippedReason).toContain("gbrain-dock serve starts it");
    }
  });

  test("uses an Ollama installed elsewhere and lets gbrain-dock serve start it", async () => {
    const ctx = tempCtx();
    const exe = join(ctx.home, "tools", "ollama.exe");
    mkdirSync(join(ctx.home, "tools"), { recursive: true });
    writeFileSync(exe, "exe");
    ctx.config.paths.ollama = exe;
    const result = await installOllama(ctx, { fetch: fakeFetch({}), spawn: fakeExtract([]) });
    expect(result).toMatchObject({ exe, installed: false });
    const saved = JSON.parse(readFileSync(join(ctx.stateDir, "config.json"), "utf8"));
    expect(saved.ollama.manage).toBe(true);
  });

  test("downloads, verifies, extracts and records paths.ollama with ollama.manage", async () => {
    const ctx = tempCtx();
    const zip = bytes("PK-fake-zip-body");
    const calls: string[][] = [];
    const progress: string[] = [];
    const fetch = fakeFetch({ [OLLAMA_SUMS]: () => new Response(`${sha(zip)}  ./${OLLAMA_ARCHIVE_NAME}\n`), [OLLAMA_ZIP]: rangeServer(zip) });
    const result = await installOllama(ctx, { fetch, spawn: fakeExtract([OLLAMA_EXE_NAME, "lib/ollama/x.dll"], calls), onProgress: (p) => progress.push(p.phase) });
    const exe = join(ollamaInstallDir(ctx), OLLAMA_EXE_NAME);
    expect(result).toEqual({ exe, installed: true });
    // The downloaded archive is what gets extracted, then removed
    expect(calls[0]).toContain(join(ctx.installDir, "downloads", OLLAMA_ARCHIVE_NAME));
    expect(existsSync(join(ctx.installDir, "downloads", OLLAMA_ARCHIVE_NAME))).toBe(false);
    expect(ctx.config.ollama.manage).toBe(true);
    const saved = JSON.parse(readFileSync(join(ctx.stateDir, "config.json"), "utf8"));
    expect(saved.paths.ollama).toBe(exe);
    expect(progress).toContain("ollama: download");
  });

  test("a checksum mismatch fails without installing", async () => {
    const ctx = tempCtx();
    const fetch = fakeFetch({ [OLLAMA_SUMS]: () => new Response(`${"0".repeat(64)}  ./${OLLAMA_ARCHIVE_NAME}\n`), [OLLAMA_ZIP]: rangeServer(bytes("zip")) });
    await expect(installOllama(ctx, { fetch, spawn: fakeExtract([OLLAMA_EXE_NAME]) })).rejects.toThrow("sha256");
    expect(existsSync(join(ollamaInstallDir(ctx), OLLAMA_EXE_NAME))).toBe(false);
  });
});

describe("installModel", () => {
  const layer = bytes("gguf-weights");
  const config = bytes('{"model_format":"gguf"}');
  const manifest = JSON.stringify({
    schemaVersion: 2,
    config: { digest: `sha256:${sha(config)}`, size: config.length },
    layers: [{ digest: `sha256:${sha(layer)}`, size: layer.length }],
  });
  const registry = (blobs: Record<string, Uint8Array> = { [sha(layer)]: layer, [sha(config)]: config }, accepts: string[] = []) => ({
    "https://registry.ollama.ai/v2/library/embeddinggemma/manifests/latest": (_url: string, init?: RequestInit) => {
      accepts.push(new Headers(init?.headers).get("accept") ?? "");
      return new Response(manifest);
    },
    "https://registry.ollama.ai/v2/library/embeddinggemma/blobs/": (url: string) => {
      const hex = url.split("sha256:")[1]!;
      return blobs[hex] ? new Response(blobs[hex] as BodyInit) : new Response("no", { status: 404 });
    },
  });

  test("parseModelName and the manifest path", () => {
    expect(parseModelName("embeddinggemma")).toEqual({ namespace: "library", name: "embeddinggemma", tag: "latest" });
    expect(parseModelName("bge-m3:567m")).toEqual({ namespace: "library", name: "bge-m3", tag: "567m" });
    expect(parseModelName("user/model:q4")).toEqual({ namespace: "user", name: "model", tag: "q4" });
    expect(manifestPath("M", "embeddinggemma")).toBe(join("M", "manifests", "registry.ollama.ai", "library", "embeddinggemma", "latest"));
  });

  test("present: the running Ollama lists the model", async () => {
    const ctx = tempCtx();
    const fetch = fakeFetch({ "http://127.0.0.1:11434/api/tags": () => jsonResponse({ models: [{ name: "embeddinggemma:latest" }] }) });
    expect(await installModel(ctx, { fetch })).toEqual({ model: "embeddinggemma", via: "present", bytes: 0 });
  });

  test("pull: POST /api/pull streams progress until success", async () => {
    const ctx = tempCtx();
    let isPulled = false;
    const bodies: unknown[] = [];
    const progress: (number | null)[] = [];
    const fetch = fakeFetch({
      "http://127.0.0.1:11434/api/tags": () => jsonResponse({ models: isPulled ? [{ name: "embeddinggemma:latest" }] : [] }),
      "http://127.0.0.1:11434/api/pull": async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        isPulled = true;
        const lines = [{ status: "pulling manifest" }, { status: "pulling abc", digest: "sha256:abc", total: 100, completed: 50 }, { status: "pulling abc", digest: "sha256:abc", total: 100, completed: 100 }, { status: "success" }];
        return new Response(lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
      },
    });
    const result = await installModel(ctx, { fetch, onProgress: (p) => progress.push(p.pct) });
    expect(result).toEqual({ model: "embeddinggemma", via: "pull", bytes: 100 });
    expect(bodies).toEqual([{ model: "embeddinggemma", stream: true }]);
    expect(progress).toContain(50);
  });

  test("pull failure falls back to the registry; blobs and manifest land where Ollama looks", async () => {
    const ctx = tempCtx();
    let isPlaced = false;
    const accepts: string[] = [];
    const fetch = fakeFetch({
      "http://127.0.0.1:11434/api/tags": () => jsonResponse({ models: isPlaced ? [{ name: "embeddinggemma:latest" }] : [] }),
      "http://127.0.0.1:11434/api/pull": () => new Response(JSON.stringify({ error: "pull model manifest: dial tcp: i/o timeout" }) + "\n"),
      ...registry(undefined, accepts),
    });
    const wrapped: FetchFn = async (url, init) => {
      const response = await fetch(url, init);
      if (url.includes("/manifests/")) isPlaced = true;
      return response;
    };
    // What a given-up ollama pull leaves behind: a preallocated -partial file and its -partial-N part records.
    const layerBlob = blobPath(ollamaModelsDir(ctx), `sha256:${sha(layer)}`);
    mkdirSync(join(layerBlob, ".."), { recursive: true });
    for (const suffix of ["-partial", "-partial-0", "-partial-1"]) writeFileSync(`${layerBlob}${suffix}`, "x");
    const result = await installModel(ctx, { fetch: wrapped });
    const models = ollamaModelsDir(ctx);
    expect(models).toBe(join(ctx.home, ".ollama", "models"));
    expect(existsSync(`${layerBlob}-partial`) || existsSync(`${layerBlob}-partial-0`)).toBe(false);
    expect(result).toEqual({ model: "embeddinggemma", via: "registry", bytes: layer.length + config.length });
    expect(accepts).toEqual(["application/vnd.docker.distribution.manifest.v2+json"]);
    expect(readFileSync(blobPath(models, `sha256:${sha(layer)}`), "utf8")).toBe("gguf-weights");
    expect(existsSync(join(models, "blobs", `sha256-${sha(config)}`))).toBe(true);
    expect(readFileSync(join(models, "manifests", "registry.ollama.ai", "library", "embeddinggemma", "latest"), "utf8")).toBe(manifest);
  });

  test("with Ollama down the registry download goes into config.ollama.modelsDir", async () => {
    const ctx = tempCtx();
    ctx.config.ollama.modelsDir = join(ctx.home, "models");
    const result = await installModel(ctx, { fetch: fakeFetch(registry()) });
    expect(result.via).toBe("registry");
    expect(existsSync(manifestPath(join(ctx.home, "models"), "embeddinggemma"))).toBe(true);
    expect(await installModel(ctx, { fetch: fakeFetch({}) })).toMatchObject({ via: "present" });
  });

  test("a blob whose content does not match its digest is rejected and no manifest is written", async () => {
    const ctx = tempCtx();
    const fetch = fakeFetch(registry({ [sha(layer)]: bytes("tampered"), [sha(config)]: config }));
    await expect(installModel(ctx, { fetch })).rejects.toThrow("sha256");
    expect(existsSync(manifestPath(ollamaModelsDir(ctx), "embeddinggemma"))).toBe(false);
  });
});

describe("installBun and installGbrainPackage", () => {
  // This platform's release asset (bun-windows-x64.zip, bun-darwin-aarch64.zip, ...).
  const BUN_ASSET = bunAssetName();
  const BUN_ZIP = bunReleaseUrl();
  const BUN_SUMS = BUN_ZIP.replace(/[^/]+$/, "SHASUMS256.txt");
  const BUN_EXE = process.platform === "win32" ? "bun.exe" : "bun";
  const noBunCtx = () => {
    const ctx = tempCtx();
    ctx.env = { ...ctx.env, PATH: "", Path: "", BUN_INSTALL: undefined, BUN_CONFIG_REGISTRY: undefined, npm_config_registry: undefined, NPM_CONFIG_REGISTRY: undefined };
    return ctx;
  };

  test("present: an existing bun is used", async () => {
    const ctx = tempCtx();
    ctx.config.paths.bun = process.execPath;
    expect(await installBun(ctx, { fetch: fakeFetch({}) })).toMatchObject({ bun: process.execPath, via: "present" });
  });

  test("download: the release zip is verified against SHASUMS256.txt and extracted", async () => {
    const ctx = noBunCtx();
    const zip = bytes("bun-zip");
    const fetch = fakeFetch({ [BUN_SUMS]: () => new Response(`${sha(zip)}  ${BUN_ASSET}.zip\n`), [BUN_ZIP]: rangeServer(zip) });
    const result = await installBun(ctx, { fetch, spawn: fakeExtract([`${BUN_ASSET}/${BUN_EXE}`]) });
    expect(result).toMatchObject({ bun: join(ctx.installDir, "bun", BUN_EXE), via: "download" });
    expect(existsSync(result.bun)).toBe(true);
  });

  test("embedded: without GitHub a compiled gbrain-dock.exe is linked as bun.exe", async () => {
    const ctx = noBunCtx();
    const dock = join(ctx.home, "gbrain-dock.exe");
    writeFileSync(dock, "compiled");
    const result = await installBun(ctx, { fetch: fakeFetch({}), execPath: dock });
    expect(result).toMatchObject({ bun: embeddedBunPath(ctx), via: "embedded" });
    expect(readFileSync(embeddedBunPath(ctx), "utf8")).toBe("compiled");
    await expect(installBun(noBunCtx(), { fetch: fakeFetch({}), execPath: "C:\\bun\\bun.exe" })).rejects.toThrow("bun download failed");
  });

  const registriesAnswer = (async () => jsonResponse({ name: "zod" })) as unknown as FetchFn;

  test("gbrain: bun install -g runs with BUN_BE_BUN, the configured npm registry and the TLS setting", async () => {
    const ctx = noBunCtx();
    ctx.env = { ...ctx.env, BUN_CONFIG_REGISTRY: undefined, npm_config_registry: undefined, NPM_CONFIG_REGISTRY: undefined };
    ctx.config.update.verifyTls = false;
    ctx.config.network.npmRegistry = "http://npm.mirror.example.com/";
    const runs: { cmd: string[]; env?: Record<string, string> }[] = [];
    const spawn: SpawnRun = async (cmd, opts) => {
      runs.push({ cmd, env: opts?.env });
      const cli = join(opts!.env!.BUN_INSTALL!, "install", "global", "node_modules", "gbrain", "src", "cli.ts");
      mkdirSync(join(cli, ".."), { recursive: true });
      writeFileSync(cli, "");
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const result = await installGbrainPackage(ctx, "C:\\b\\bun.exe", { spawn, fetch: registriesAnswer });
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("from http://npm.mirror.example.com");
    expect(runs[0]!.cmd).toEqual(["C:\\b\\bun.exe", "install", "-g", "github:garrytan/gbrain#stable"]);
    expect(runs[0]!.env).toMatchObject({ BUN_BE_BUN: "1", BUN_CONFIG_REGISTRY: "http://npm.mirror.example.com", NODE_TLS_REJECT_UNAUTHORIZED: "0", BUN_INSTALL: join(ctx.home, ".bun") });
    expect((await installGbrainPackage(ctx, "C:\\b\\bun.exe", { spawn, fetch: registriesAnswer })).detail).toContain("already installed");
    expect(runs.length).toBe(1);
  });

  test("gbrain: without a configured registry only npmjs is tried, twice for a failed resolve, and the failure is reported once", async () => {
    const ctx = noBunCtx();
    ctx.env = { ...ctx.env, BUN_CONFIG_REGISTRY: undefined, npm_config_registry: undefined, NPM_CONFIG_REGISTRY: undefined };
    const registries: (string | undefined)[] = [];
    const spawn: SpawnRun = async (_cmd, opts) => {
      registries.push(opts?.env?.BUN_CONFIG_REGISTRY);
      return { exitCode: 1, stdout: "", stderr: "error: abort-controller@^3.0.0 failed to resolve" };
    };
    const result = await installGbrainPackage(ctx, "C:\\b\\bun.exe", { spawn, fetch: registriesAnswer });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("failed to resolve");
    expect(registries).toEqual(["https://registry.npmjs.org", "https://registry.npmjs.org"]);
  });

  test("npm registry order: a user-set registry first, then the configured mirror, then npmjs", async () => {
    const ctx = tempCtx();
    ctx.env = { ...ctx.env, BUN_CONFIG_REGISTRY: undefined, npm_config_registry: undefined, NPM_CONFIG_REGISTRY: undefined };
    const answers = (async () => jsonResponse({ name: "zod" })) as unknown as FetchFn;
    expect((await planNpmRegistries(ctx, answers)).order).toEqual(["https://registry.npmjs.org"]);
    ctx.config.network.npmRegistry = "http://mirror.example/";
    expect((await planNpmRegistries(ctx, answers)).order).toEqual(["http://mirror.example", "https://registry.npmjs.org"]);
    ctx.env = { ...ctx.env, BUN_CONFIG_REGISTRY: "http://mine" };
    expect((await planNpmRegistries(ctx, answers)).order[0]).toBe("http://mine");
  });
});

describe("gbrain-dock setup --install", () => {
  test("installs bun, gbrain, Ollama and the model in that order; a failure keeps the manual command", async () => {
    const { runSetup } = await import("../src/commands/setup.ts");
    const { fakeGbrain } = await import("./engine-helpers.ts");
    const ctx = tempCtx({ apply: true });
    ctx.env = { ...ctx.env, PATH: "", Path: "", BUN_INSTALL: undefined };
    const order: string[] = [];
    const run = await runSetup(ctx, { installMissing: true }, {
      gbrain: fakeGbrain(() => ({}), false),
      engine: null,
      fetch: fakeFetch({}),
      installBun: async () => (order.push("bun"), { bun: "C:\b\bun.exe", via: "download" }),
      installGbrain: async () => (order.push("gbrain"), { ok: true, detail: "ok" }),
      installOllama: async () => (order.push("ollama"), { exe: "C:\o\ollama.exe", installed: true }),
      installModel: async () => {
        order.push("model");
        throw new Error("registry blocked");
      },
    });
    expect(order).toEqual(["bun", "gbrain", "ollama", "model"]);
    const byId = Object.fromEntries(run.steps.map((step) => [step.id, step]));
    expect(byId.bun!.outcome).toBe("done");
    expect(byId.ollama!.outcome).toBe("done");
    expect(byId["ollama-model"]!).toMatchObject({ outcome: "failed", error: "registry blocked" });
    expect(byId["ollama-model"]!.command).toContain("registry.ollama.ai");
  });

  test("without --install the Ollama and model steps stay manual", async () => {
    const { runSetup } = await import("../src/commands/setup.ts");
    const { fakeGbrain } = await import("./engine-helpers.ts");
    const run = await runSetup(tempCtx(), {}, { gbrain: fakeGbrain(() => ({})), engine: null, fetch: fakeFetch({}) });
    const kinds = Object.fromEntries(run.steps.map((step) => [step.id, step.kind]));
    expect(kinds.ollama).toBe("manual");
    expect(kinds["ollama-model"]).toBe("manual");
  });
});
