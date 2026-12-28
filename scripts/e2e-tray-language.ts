// Starts the program with its tray icon, changes the language while it runs and reads the icon's menu after each change:
// the menu, and what a command prints, have to be in the new language without a restart.
//
//   bun scripts/e2e-tray-language.ts --exe dist/gbrain-dock.exe [--shots <folder>]
//
// On macOS the program must be inside the app (<name>.app/Contents/MacOS), next to DockMenu.
// It needs a signed-in desktop and moves the mouse: for a CI runner, not for the computer you work on.

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const value = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const exe = resolve(value("--exe") ?? "dist/gbrain-dock.exe");
const shots = resolve(value("--shots") ?? "shots");
const home = mkdtempSync(join(realpathSync(tmpdir()), "tray-language-"));
const UI_PORT = 3391;
const PAGE = `http://127.0.0.1:${UI_PORT}`;
const MENU = ["tray.01", "tray.02", "tray.03", "tray.feedback", "tray.04"];
const PRINTED = "uninstall.step.autostart";
const READ_FOR_MILLISECONDS = 40_000;
// An isolated home hides the icon unless this is 0
const env = { ...process.env, GBRAIN_DOCK_HEADLESS: "0", GBRAIN_DOCK_OPEN_URL_LOG: join(home, "opened.log") };

const run = (command: string, args: string[]) => {
  const done = spawnSync(command, args, { encoding: "utf8", timeout: 90_000, env });
  return { text: `${done.stdout ?? ""}`.trim(), error: `${done.stderr ?? ""}`.trim() };
};

const MAC_ITEM = 'tell application "System Events" to tell process "DockMenu" to';
function readMenu(name: string): { items: string[]; error: string } {
  const picture = join(shots, `${name}.png`);
  if (process.platform !== "darwin") {
    const read = run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dir, "e2e-tray.ps1"), "GBrain-Dock*", picture]);
    return { items: read.text.split(/\r?\n/).filter(Boolean), error: read.error };
  }
  // A click does not return while the menu is open, so it runs beside the reading and the picture
  spawn("osascript", ["-e", `${MAC_ITEM} click menu bar item 1 of menu bar (count of menu bars)`], { stdio: "ignore" });
  spawnSync("sleep", ["2"]);
  run("screencapture", ["-x", picture]);
  const read = run("osascript", ["-e", `${MAC_ITEM} get name of every menu item of menu 1 of menu bar item 1 of menu bar (count of menu bars)`]);
  run("osascript", ["-e", 'tell application "System Events" to key code 53']);
  return { items: read.text.split(", ").filter((item) => item && item !== "missing value"), error: read.error };
}

const words = async (locale: string) => (await Bun.file(join(import.meta.dir, "..", "src", "locales", `${locale}.json`)).json()) as Record<string, string>;
const dock = (...args: string[]) => run(exe, [...args, "--home", home]);
let failures = 0;
function check(label: string, isRight: boolean, detail: string): void {
  if (!isRight) failures += 1;
  console.log(`${isRight ? "ok  " : "FAIL"} ${label}: ${detail.replace(/\s+/g, " ").slice(0, 2000)}`);
}

async function checkLanguage(locale: string): Promise<void> {
  const text = await words(locale);
  const expected = MENU.map((key) => text[key]!);
  const deadline = Date.now() + READ_FOR_MILLISECONDS;
  let menu = readMenu(locale);
  while (!expected.every((item) => menu.items.includes(item)) && Date.now() < deadline) menu = readMenu(locale);
  const isRight = expected.every((item) => menu.items.includes(item));
  check(`tray menu in ${locale}`, isRight, `${menu.items.join(" | ")} ${isRight ? "" : menu.error}`);
  const printed = dock("uninstall").text;
  check(`command output in ${locale}`, printed.includes(text[PRINTED]!), text[PRINTED]!);
}

mkdirSync(shots, { recursive: true });
for (const setting of [`uiPort=${UI_PORT}`, "port=3392", "language=en"]) dock("config", "--set", setting, "--apply");
const server = spawn(exe, ["serve", "--tray", "--home", home], { env, stdio: "ignore" });
try {
  for (let wait = 0; wait < 60 && !(await fetch(PAGE).then((r) => r.ok, () => false)); wait += 1) await Bun.sleep(500);
  await checkLanguage("en");
  for (const locale of ["ko", "ja", "zh-CN", "en"]) {
    dock("config", "--set", `language=${locale}`, "--apply");
    await checkLanguage(locale);
  }
  check("the same process all along", server.exitCode === null, `pid ${server.pid}`);
} finally {
  dock("serve", "--stop");
}
console.log(failures === 0 ? "[tray-language] all right" : `[tray-language] ${failures} wrong`);
process.exit(failures === 0 ? 0 : 1);
