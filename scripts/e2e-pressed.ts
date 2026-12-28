// The pressed-setup case of e2e.ts: a computer with neither gbrain nor PostgreSQL gets a working brain on Dock's own PostgreSQL
// from the buttons of the first page alone. Run with a released program (.github/workflows/e2e-released.yml).

import { mkdtempSync, readFileSync } from "node:fs";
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
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  maintain(box: Box): Promise<any>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
}

const MINUTE = 60_000;

export async function pressedSetup({ exe, removeSandbox, configure, run, healthy, maintain, check, stateDir }: Helpers): Promise<void> {
  // A plain folder name: PostgreSQL refuses one in another script than the computer's
  const box: Box = { home: mkdtempSync(join(tmpdir(), "gbd-e2e-pressed-")), real: false, exe };
  const api = async (path: string): Promise<any> => {
    const runDir = join(stateDir(box), "run");
    const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
    return ((await (await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, { headers: { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim() } })).json()) as { data?: any }).data;
  };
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
