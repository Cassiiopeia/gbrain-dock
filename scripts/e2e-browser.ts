// The page of a running box in a real Edge, pressed the way a person presses it. Needs playwright-core and Edge.
// GBRAIN_DOCK_E2E_SHOTS=<folder> keeps a picture of each step.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../src/core/context.ts";
import { withSessionCode } from "../src/ui/session.ts";

export interface Pressing {
  /** Waits for the element, keeps a picture of the page, then presses the element itself (a first-visit card may lie over it). */
  press(selector: string, shot: string, waitMs?: number): Promise<void>;
  waitFor(selector: string, waitMs?: number): Promise<void>;
  text(selector: string): Promise<string>;
  shot(name: string): Promise<void>;
  close(): Promise<void>;
}

export async function openBrowser(stateDir: string, view: string): Promise<Pressing> {
  // Installed by the workflow only
  const playwrightName = "playwright-core";
  const { chromium } = await import(playwrightName);
  const browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, locale: "en-US" });
  const { uiPort } = JSON.parse(readFileSync(join(stateDir, "run", "serve.json"), "utf8"));
  await page.goto(await withSessionCode({ stateDir } as Ctx, `http://127.0.0.1:${uiPort}/#${view}`));
  const shots = process.env.GBRAIN_DOCK_E2E_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const shot = async (name: string) => {
    if (!shots) return;
    // A screen that fades in is taken once it is there
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(shots, `${name}.jpg`), type: "jpeg", quality: 70 });
  };
  const waitFor = async (selector: string, waitMs = 60_000) => {
    try {
      await page.waitForSelector(selector, { timeout: waitMs });
    } catch (e) {
      await shot("not-there");
      throw new Error(`${selector} did not appear within ${waitMs / 1000} s; the page says: ${(await page.innerText("body")).replace(/\s+/g, " ").slice(0, 800)}`);
    }
  };
  return {
    waitFor,
    shot,
    text: async (selector) => (await page.innerText(selector)).replace(/\s+/g, " ").trim(),
    press: async (selector, name, waitMs) => {
      await waitFor(selector, waitMs);
      await page.$eval(selector, (element: any) => element.scrollIntoView({ block: "center" }));
      await shot(name);
      await page.$eval(selector, (element: any) => element.click());
      console.log(`    pressed ${name}`);
    },
    close: () => browser.close(),
  };
}
