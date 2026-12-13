// Closed-network options (#36) and the "how to change settings" block for AI tools (#43), each on and off.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.ts";
import { loadConfig } from "../src/core/config.ts";
import { gbrainEnv, makeCtx, type Ctx } from "../src/core/context.ts";
import { latestGbrain } from "../src/core/gbrain-update.ts";
import { prepareGbrainSource } from "../src/core/gbrain-source.ts";
import { settingsGuideSteps } from "../src/harness/settings-guide.ts";
import { applyPlan } from "../src/harness/executor.ts";
import type { HarnessCtx, Target } from "../src/harness/types.ts";
import { networkPatch } from "../src/ui/engine-adapter.ts";

const tempHome = () => realpathSync(mkdtempSync(join(tmpdir(), "dock-closed-")));
const DEPENDENCY_URL = "https://github.com/example/dependency/releases/download/v1/dependency.tgz";

/** A minimal gbrain source archive (one folder with package.json), optionally with its URL dependency beside it. */
async function sourceFolder(home: string, opts: { withDependency: boolean }): Promise<string> {
  const folder = join(home, "mirror");
  mkdirSync(join(folder, "gbrain-1.2.3"), { recursive: true });
  writeFileSync(join(folder, "gbrain-1.2.3", "package.json"), JSON.stringify({ name: "gbrain", version: "1.2.3", dependencies: { dependency: DEPENDENCY_URL } }));
  const archive = join(folder, "gbrain.tar.gz");
  expect(await Bun.spawn(["tar", "-czf", archive, "-C", folder, "gbrain-1.2.3"]).exited).toBe(0);
  if (opts.withDependency) writeFileSync(join(folder, "dependency.tgz"), "dependency bytes");
  return archive;
}

const set = async (home: string, assignment: string) => (await run(["config", "--set", assignment, "--apply", "--home", home])).result;

const inherited = process.env.GBRAIN_SELF_UPGRADE_MODE as string;

test("update.check off also turns gbrain's own start-up check off; on leaves it alone", async () => {
  const home = tempHome();
  try {
    expect(gbrainEnv(makeCtx({ home })).GBRAIN_SELF_UPGRADE_MODE).toBe(inherited);
    expect((await set(home, "update.check=false")).ok).toBe(true);
    expect(gbrainEnv(makeCtx({ home })).GBRAIN_SELF_UPGRADE_MODE).toBe("off");
    expect((await set(home, "update.check=true")).ok).toBe(true);
    expect(gbrainEnv(makeCtx({ home })).GBRAIN_SELF_UPGRADE_MODE).toBe(inherited);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("gbrain.installSource set: version and package come from the mirror, with no network request", async () => {
  const home = tempHome();
  try {
    const archive = await sourceFolder(home, { withDependency: true });
    expect((await set(home, `gbrain.installSource=${archive}`)).ok).toBe(true);
    const ctx = makeCtx({ home });
    const offline = async () => {
      throw new Error("no network in this test");
    };
    expect((await latestGbrain(ctx, offline)).version).toBe("1.2.3");
    const prepared = await prepareGbrainSource(ctx, { fetch: offline as never });
    const unpacked = join(home, "unpacked");
    mkdirSync(unpacked);
    expect(await Bun.spawn(["tar", "-xzf", prepared.spec, "-C", unpacked]).exited).toBe(0);
    const spec = JSON.parse(readFileSync(join(unpacked, "gbrain-1.2.3", "package.json"), "utf8")).dependencies.dependency as string;
    expect(spec.startsWith("file:")).toBe(true);
    expect(existsSync(spec.slice("file:".length))).toBe(true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("gbrain.installSource unset: the version is asked of GitHub", async () => {
  const home = tempHome();
  try {
    const asked: string[] = [];
    await latestGbrain(makeCtx({ home }), async (url) => {
      asked.push(url);
      return new Response(JSON.stringify({ sha: "0".repeat(40), version: "9.9.9" }));
    });
    expect(asked.some((url) => url.includes("github"))).toBe(true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a mirror without the URL dependency names the file to copy", async () => {
  const home = tempHome();
  try {
    const archive = await sourceFolder(home, { withDependency: false });
    await set(home, `gbrain.installSource=${archive}`);
    await expect(prepareGbrainSource(makeCtx({ home }))).rejects.toThrow("put dependency.tgz next to the gbrain archive");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("install source and tool paths are checked when set, and an empty value clears them", async () => {
  const home = tempHome();
  try {
    for (const bad of ["gbrain.installSource=gbrain.tar.gz", "gbrain.installSource=https://files.example.internal/gbrain.zip", "paths.bun=bun"]) expect((await set(home, bad)).ok).toBe(false);
    expect((await set(home, "gbrain.installSource=https://files.example.internal/gbrain/gbrain.tar.gz")).ok).toBe(true);
    expect((await set(home, "gbrain.installSource=")).ok).toBe(true);
    expect(loadConfig(join(home, ".gbrain-dock")).gbrain.installSource).toBeNull();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the settings screen values map to their config keys", () => {
  expect(networkPatch({ gbrainSource: "/mirror/gbrain.tar.gz", bunPath: "/opt/bun", ollamaManage: false })).toEqual({
    paths: { bun: "/opt/bun" },
    gbrain: { installSource: "/mirror/gbrain.tar.gz" },
    ollama: { manage: false },
  });
});

test("agentGuide.settings: on writes the block, off again removes only that block, never on writes nothing", async () => {
  const home = tempHome();
  try {
    const file = join(home, "AGENTS.md");
    writeFileSync(file, "my own notes\n");
    const target: Target = { harness: "codex", id: "test", label: "test", root: home } as Target;
    const harnessCtx = (): HarnessCtx => ({ ...(makeCtx({ home, apply: true }) as Ctx), mcp: { url: "http://127.0.0.1:1/mcp", token: null }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: null, timedOut: false }) } });
    const apply = async () => {
      const steps = settingsGuideSteps(harnessCtx(), target, file);
      if (steps.length) await applyPlan(harnessCtx(), { harness: "codex", target, operation: "install", steps, warnings: [] });
      return readFileSync(file, "utf8");
    };
    expect(await apply()).toBe("my own notes\n");
    await set(home, "agentGuide.settings=true");
    const on = await apply();
    expect(on).toContain("my own notes");
    expect(on).toContain("gbrain-dock config --set key=value");
    await set(home, "agentGuide.settings=false");
    const off = await apply();
    expect(off).toContain("my own notes");
    expect(off).not.toContain("config --set");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
