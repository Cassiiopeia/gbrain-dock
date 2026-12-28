// The pressed-setup case of e2e.ts: a computer with neither gbrain nor PostgreSQL gets a working brain on Dock's own PostgreSQL
// from the buttons of the first page alone. The pressed-undo case: the copy of a brain is undone from the settings screen.
// Run with a released program (.github/workflows/e2e-released.yml).

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import { openBrowser } from "./e2e-browser.ts";
import type { Box, run as runProgram } from "./e2e.ts";

interface Helpers {
  exe: string;
  removeSandbox(box: Box): Promise<void>;
  configure(box: Box): Promise<void>;
  install(box: Box): Promise<void>;
  stop(box: Box): Promise<void>;
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  maintain(box: Box): Promise<any>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
}

const MINUTE = 60_000;

/** The running program's own API: the ports and the token are read anew each time, it starts again in between. */
const apiOf = (stateDir: string) => async (path: string, body?: unknown): Promise<any> => {
  const runDir = join(stateDir, "run");
  const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
  const headers = { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim(), "content-type": "application/json" };
  const answer = (await (await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, { headers, method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body) })).json()) as { ok: boolean; data?: any };
  if (!answer.ok) throw new Error(`${path}: ${JSON.stringify(answer)}`);
  return answer.data;
};

export async function pressedSetup({ exe, removeSandbox, configure, run, healthy, maintain, check, stateDir }: Helpers): Promise<void> {
  // A plain folder name: PostgreSQL refuses one in another script than the computer's
  const box: Box = { home: mkdtempSync(join(tmpdir(), "gbd-e2e-pressed-")), real: false, exe };
  const api = apiOf(stateDir(box));
  try {
    await configure(box);
    await run(box, []);
    const page = await openBrowser(stateDir(box), "first-setup");
    try {
      await page.press('[data-fs="start"]', "setup-1-welcome");
      await page.press('[data-fs-open="storage"]', "setup-2-what-was-found", 2 * MINUTE);
      await page.waitFor('input[name="fs-storage"][value="private"]');
      await page.press('input[name="fs-storage"][value="private"]', "setup-3-storage");
      await page.press('[data-fs="go"]:not([disabled])', "setup-4-postgresql-chosen", 2 * MINUTE);
      await Bun.sleep(3000);
      await page.shot("setup-5-installing");

      let flow: any = null;
      const deadline = Date.now() + 25 * MINUTE;
      while (!["done", "partial", "failed"].includes(flow?.status) && Date.now() < deadline) {
        await Bun.sleep(3000);
        const server = await api("/database/private").catch(() => null);
        if (server?.run?.phase === "failed") throw new Error(`the database was not set up: ${JSON.stringify(server.run)}`);
        // The program starts again in between: no answer is no result
        flow = await api("/onboarding/flow").catch(() => null);
      }
      await page.shot("setup-6-ended");
      console.log(`    ${(flow?.steps ?? []).map((step: any) => `${step.id} ${step.status}`).join(", ")}`);
      check(flow?.status === "done", `the set-up ends done (${flow?.steps?.find((step: any) => step.status === "failed")?.detail ?? flow?.status})`);
    } finally {
      await page.close();
    }
    const { data: server } = await run(box, ["private-server"]);
    console.log(`    private-server: ${JSON.stringify(server)}`);
    await healthy(box);
    await maintain(box);
    const listed = await makeGbrainRunner(makeCtx({ home: box.home })).run(["list", "--limit", "50"], { timeoutMs: 120_000 });
    console.log(`    pages: ${listed.stdout.trim().split("\n").join(" | ").slice(0, 300)}`);
    check(listed.stdout.includes("guide"), "the document was stored in it");
    const config = JSON.parse(readFileSync(join(box.home, ".gbrain", "config.json"), "utf8"));
    check(config.engine === "postgres", `the brain is on PostgreSQL (${config.engine})`);
  } finally {
    await removeSandbox(box);
  }
}

/** A brain is copied with one AI tool connected to it, then the copy is undone with the two buttons a person presses. */
export async function pressedUndo({ exe, removeSandbox, configure, install, run, stop, healthy, maintain, check, stateDir }: Helpers): Promise<void> {
  const box: Box = { home: mkdtempSync(join(tmpdir(), "gbd-e2e-undo-")), real: false, exe };
  const api = apiOf(stateDir(box));
  const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
  const close = async () => {
    await stop(box);
    await Bun.sleep(5000);
  };
  try {
    await configure(box);
    await install(box);
    await run(box, []);
    await healthy(box);
    await maintain(box);
    await close();

    const oldHome = join(box.home, "my old brain");
    const source = join(oldHome, ".gbrain");
    mkdirSync(oldHome);
    // gbrain's sockets stay behind on Windows after it stopped, and they cannot be read as files
    cpSync(join(box.home, ".gbrain"), source, { recursive: true, filter: (path) => !path.endsWith(".sock") });
    writeFileSync(join(source, "config.json"), JSON.stringify({ ...readJson(join(source, "config.json")), database_path: join(source, "brain.pglite") }, null, 2));
    const settings = join(box.home, ".claude.json");
    const mine = { "my-gbrain": { command: "gbrain", args: ["serve"], env: { GBRAIN_HOME: oldHome } } };
    writeFileSync(settings, JSON.stringify({ ...(existsSync(settings) ? readJson(settings) : {}), mcpServers: mine }, null, 2));
    const print = () => readdirSync(source, { recursive: true, encoding: "utf8" }).filter((name) => !name.endsWith(".sock")).sort().map((name) => `${name} ${statSync(join(source, name)).size} ${statSync(join(source, name)).mtimeMs}`).join("\n");
    const before = print();

    await run(box, []);
    await api("/brain-import/apply", { source, repointTools: ["claude-code"] });
    let copied: any = null;
    for (let i = 0; i < 180 && !["done", "failed", "stopped"].includes(copied?.phase); i++, await Bun.sleep(1000)) copied = await api("/brain-import/progress");
    check(copied?.phase === "done", `the brain is copied (${copied?.error?.message ?? copied?.phase})`);
    // The first setup's page connects the tools left on right after the copy
    await api("/harness/apply", { operation: "install", harness: "claude-code" });
    const names = () => Object.keys(readJson(settings).mcpServers ?? {});
    check(names().length === 1 && names()[0] !== "my-gbrain", `the AI tool uses the copy (${names().join(", ")})`);

    const page = await openBrowser(stateDir(box), "settings");
    try {
      await page.press("[data-undo-copy]", "undo-1-settings");
      await page.waitFor("#modal-footer .btn-primary");
      console.log(`    it asks: ${await page.text("#modal-body")}`);
      await page.press("#modal-footer .btn-primary:not([disabled])", "undo-2-asked");
      // The result has one button, the question had two
      await page.waitFor("#modal-footer .btn-primary:only-child", 3 * MINUTE);
      await page.shot("undo-3-done");
      console.log(`    it says: ${await page.text("#modal-title")}. ${await page.text("#modal-body")}`);
      await page.press("#modal-footer .btn-primary:only-child", "undo-4-closed");
    } finally {
      await page.close();
    }
    check((await api("/brain-import/undo")).record === null, "there is nothing left to undo");
    check(JSON.stringify(readJson(settings).mcpServers["my-gbrain"]) === JSON.stringify(mine["my-gbrain"]) && names().length === 1, "the AI tool is connected as it was before the copy");
    check(print() === before, "the brain it was copied from is as it was");
  } finally {
    await removeSandbox(box);
  }
}
