// The app rollback button on real Windows: released old exe, update to a newer build, go back, all pressed in the Updates screen.
//
//   bun scripts/e2e-rollback.ts --old <released exe> --old-version <x.y.z> --new <built exe> --new-version <x.y.z> --shots <folder>
//
// Everything lives in a temporary --home, so it never touches an installed gbrain-dock. Needs playwright-core and Edge.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const value = (name: string) => {
  const found = process.argv[process.argv.indexOf(name) + 1];
  if (!process.argv.includes(name) || !found) throw new Error(`missing ${name}`);
  return found;
};
const oldExe = resolve(value("--old"));
const newExe = resolve(value("--new"));
const oldVersion = value("--old-version");
const newVersion = value("--new-version");
const shots = resolve(value("--shots"));
mkdirSync(shots, { recursive: true });

function check(condition: unknown, what: string): void {
  if (!condition) throw new Error(`check failed: ${what}`);
  console.log(`    ok  ${what}`);
}

// The release feed: the newer build, served locally.
const exeBytes = readFileSync(newExe);
const sha256 = new Bun.CryptoHasher("sha256").update(exeBytes).digest("hex");
const feed = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/latest.json") return Response.json({ version: newVersion, url: `${new URL(request.url).origin}/gbrain-dock.exe`, sha256, channel: "stable", publishedAt: new Date().toISOString() });
    if (path === "/gbrain-dock.exe") return new Response(exeBytes);
    return new Response("not found", { status: 404 });
  },
});

const freePort = () => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = probe;
  probe.stop(true);
  return port!;
};

const home = mkdtempSync(join(tmpdir(), "gbd rollback "));
const stateDir = join(home, ".gbrain-dock");
const installed = join(home, "AppData", "Local", "gbrain-dock", "gbrain-dock.exe");
const uiPort = freePort();
const env = { ...process.env, GBRAIN_DOCK_HEADLESS: "1" };

function run(exe: string, args: string[]): string {
  const done = Bun.spawnSync([exe, ...args, "--home", home], { env, stdout: "pipe", stderr: "pipe", timeout: 120_000 });
  const text = `${done.stdout}\n${done.stderr}`;
  if (done.exitCode !== 0) throw new Error(`${args.join(" ")} exited ${done.exitCode}: ${text.slice(-1500)}`);
  return text;
}

const config = () => JSON.parse(readFileSync(join(stateDir, "config.json"), "utf8"));
const logTail = () => {
  const log = join(stateDir, "logs", "gbrain-dock.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(-40).join("\n") : "(no log)";
};

/** The Updates screen's data as the running program answers it; null while it restarts. */
async function updateState(): Promise<any> {
  try {
    const token = readFileSync(join(stateDir, "run", "ui-token"), "utf8").trim();
    const response = await fetch(`http://127.0.0.1:${uiPort}/api/update`, { headers: { "X-GBRAIN-DOCK-Token": token }, signal: AbortSignal.timeout(5000) });
    return ((await response.json()) as { data?: unknown }).data ?? null;
  } catch {
    // Refused or no token file: the program is between two versions.
    return null;
  }
}

async function waitForVersion(version: string): Promise<any> {
  for (const deadline = Date.now() + 240_000; Date.now() < deadline; await Bun.sleep(2000)) {
    const state = await updateState();
    if (state?.currentVersion === version && !state.updating) return state;
  }
  throw new Error(`version ${version} did not come up\n${logTail()}`);
}

/** The data a rollback must leave alone: settings (but the automatic update switch) and the brain folder. */
function dataSnapshot(): string {
  const settings = config();
  delete settings.update.auto;
  return JSON.stringify({ settings, brain: readFileSync(join(home, ".gbrain", "keep.txt"), "utf8"), state: readFileSync(join(stateDir, "keep.txt"), "utf8") });
}

const playwrightName = "playwright-core";
const { chromium } = await import(playwrightName);
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });

/** Opens the Updates screen and presses one of its buttons. */
async function press(button: string, shot: string): Promise<void> {
  await page.goto(`http://127.0.0.1:${uiPort}/#update`);
  await page.reload();
  await page.waitForSelector(`${button}:not([disabled])`, { timeout: 60_000 });
  await page.screenshot({ path: join(shots, `${shot}.png`), fullPage: true });
  // A first-visit card may lie over the button: press the element itself.
  await page.$eval(button, (element: any) => element.click());
}

try {
  mkdirSync(join(home, "AppData", "Local", "gbrain-dock"), { recursive: true });
  copyFileSync(oldExe, installed);
  for (const [key, setting] of [["port", freePort()], ["uiPort", uiPort], ["update.source", `http://127.0.0.1:${feed.port}`], ["update.auto", false], ["ollama.manage", false], ["ollama.url", "http://127.0.0.1:9"], ["gbrain.autoUpdate", false]]) {
    run(installed, ["config", "--set", `${key}=${setting}`, "--apply"]);
  }
  mkdirSync(join(home, ".gbrain"), { recursive: true });
  writeFileSync(join(home, ".gbrain", "keep.txt"), "brain data");
  writeFileSync(join(stateDir, "keep.txt"), "app data");

  console.log("  start the old release");
  Bun.spawn([installed, "serve", "--home", home], { env, stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref();
  await waitForVersion(oldVersion);

  console.log("  update with the Updates screen");
  await press("#upd-check", "1-old-check");
  await press("#upd-apply", "2-old-update");
  const updated = await waitForVersion(newVersion);
  check(updated.rollbackVersion === oldVersion, `the new version offers to go back to ${oldVersion} (${updated.rollbackVersion})`);

  console.log("  turn automatic updates on, then go back");
  await page.goto(`http://127.0.0.1:${uiPort}/#update`);
  await page.reload();
  await page.waitForSelector("#upd-auto");
  if (!(await page.isChecked("#upd-auto"))) await page.$eval("#upd-auto", (element: any) => element.click());
  for (let i = 0; i < 20 && !config().update.auto; i++) await Bun.sleep(500);
  check(config().update.auto === true, "automatic updates are on before going back");
  const before = dataSnapshot();
  await press("#upd-rollback", "3-new-rollback");
  await waitForVersion(oldVersion);
  check(true, `the program is back on ${oldVersion}`);
  check(config().update.auto === false, "automatic updates are off");
  check(dataSnapshot() === before, "settings, app data and the brain folder are unchanged");
  // The automatic check runs shortly after a start: the version must stay.
  await Bun.sleep(90_000);
  const later = await updateState();
  check(later?.currentVersion === oldVersion, `still ${oldVersion} 90 seconds later`);
  await page.goto(`http://127.0.0.1:${uiPort}/#update`);
  await page.reload();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(shots, "4-after.png"), fullPage: true });
  console.log("rollback ok");
} catch (error) {
  console.error(logTail());
  await page.screenshot({ path: join(shots, "failed.png"), fullPage: true });
  throw error;
} finally {
  await browser.close();
  Bun.spawnSync([installed, "serve", "--stop", "--apply", "--home", home], { env, timeout: 60_000 });
  feed.stop(true);
}
process.exit(0);
