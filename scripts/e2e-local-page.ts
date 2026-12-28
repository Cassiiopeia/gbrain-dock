// Opens the local page the way a person's double-click does, through the system's default browser, and reads what that
// browser then shows: the part of the address after the "#" carries the one-time code, so a browser that is started
// without it leaves the person with no way in.
//
//   bun scripts/e2e-local-page.ts --exe dist/gbrain-dock [--shots <folder>] [--languages ko-KR=ko,ja-JP=ja]
//
// On macOS it reads the requests Safari sends instead of the page (e2e-loopback.ts), then changes the computer's language
// and starts with a new home each time: the first page has to follow it.
// Windows has to have a language installed first, so there it does that only with --languages.
// It needs a signed-in desktop, leaves browser tabs open and the language changed: for a CI runner, not for the computer you work on.

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Exchange, recordLoopback } from "./e2e-loopback.ts";

const argv = process.argv.slice(2);
const value = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const exe = resolve(value("--exe") ?? "dist/gbrain-dock");
const shots = value("--shots") ? resolve(value("--shots")!) : null;
const newHome = () => mkdtempSync(join(realpathSync(tmpdir()), "local-page-"));
const isMac = process.platform === "darwin";
const NOTICE = "Open this page from the app";
const FIRST_PAGE_TITLE = "firstSetup.welcomeTitle";
const TAB_NAME = "core.13";
const READ_FOR_MILLISECONDS = 60_000;
const env = { ...process.env, GBRAIN_DOCK_UI_WINDOW: "browser", GBRAIN_DOCK_HEADLESS: undefined };

const run = (command: string, args: string[]) => {
  const done = spawnSync(command, args, { encoding: "utf8", timeout: 90_000 });
  return { code: done.status, text: `${done.stdout ?? ""}`.trim(), error: `${done.stderr ?? ""}`.trim() };
};
const windowScript = (...args: string[]) => run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dir, "e2e-window.ps1"), ...args]);

interface Shown {
  address: string;
  text: string;
  error: string;
}

/** The address bar and the words on the page, read from Edge's window itself. */
function readBrowser(): Shown {
  const listed = windowScript("list", "*Edge*");
  const addressBar = windowScript("value", "*Edge*", "*ddress*");
  return { address: addressBar.text, text: listed.text, error: listed.error || addressBar.error };
}

function shot(name: string): void {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const file = join(shots, `${name}.png`);
  if (isMac) run("screencapture", ["-x", file]);
  else windowScript("shot", file);
}

/** Reads until the page shows what is waited for; the last reading either way. */
async function readUntil(isThere: (shown: Shown) => boolean): Promise<Shown> {
  const deadline = Date.now() + READ_FOR_MILLISECONDS;
  let shown = readBrowser();
  while (!isThere(shown) && Date.now() < deadline) {
    await Bun.sleep(2000);
    shown = readBrowser();
  }
  return shown;
}

let failures = 0;
function check(label: string, isRight: boolean, detail: string): void {
  if (!isRight) failures += 1;
  console.log(`${isRight ? "ok  " : "FAIL"} ${label}: ${detail.replace(/\s+/g, " ").slice(0, 400)}`);
}

let home = newHome();
const dock = (...args: string[]) => spawnSync(exe, [...args, "--home", home], { encoding: "utf8", env, timeout: 120_000 });

const wordsIn = async (locale: string, key: string): Promise<string> => (await Bun.file(join(import.meta.dir, "..", "assets", "ui", "locales", `${locale}.json`)).json())[key];
/** Line breaks fall differently in a page's text than in the locale file. */
const says = (shown: Shown, words: string) => shown.text.replace(/\s+/g, "").includes(words.replace(/\s+/g, ""));

/** Safari's tab names, which System Events may read on a runner without a permission question. */
const safariTitle = () => run("osascript", ["-e", 'tell application "System Events" to get name of window 1 of process "Safari"']).text;

/** The computer's display language: the first entry of the list in System Settings, or Windows' own list with the language installed. */
function setComputerLanguage(language: string): void {
  if (isMac) run("defaults", ["write", "-g", "AppleLanguages", "-array", language]);
  else run("reg", ["add", "HKCU\\Control Panel\\Desktop", "/v", "PreferredUILanguages", "/t", "REG_MULTI_SZ", "/d", language, "/f"]);
}

/** A new home on a computer in this language: the page it opens has to be in it. */
async function checkFirstStartIn(systemLanguage: string, locale: string): Promise<void> {
  setComputerLanguage(systemLanguage);
  if (!isMac) console.log(`Windows says: ${run("powershell", ["-NoProfile", "-Command", "(Get-UICulture).Name"]).text}`);
  home = newHome();
  const { url } = launch();
  const page = await (await fetch(url)).text();
  const words = await wordsIn(locale, isMac ? TAB_NAME : FIRST_PAGE_TITLE);
  const shown = () => (isMac ? safariTitle() : readBrowser().text);
  const deadline = Date.now() + READ_FOR_MILLISECONDS;
  while (!shown().includes(words) && Date.now() < deadline) await Bun.sleep(2000);
  shot(`first-start-${locale}`);
  check(`first start on a ${systemLanguage} computer is in ${locale}`, page.includes(`<html lang="${locale}"`) && shown().includes(words), `the browser shows "${shown().includes(words) ? words : shown()}"`);
  dock("serve", "--stop");
}

function launch(): { url: string } {
  const launched = dock("launch");
  const answer = JSON.parse(launched.stdout) as { data?: { url: string; window: { mode: string } } };
  check("launch opened the default browser", answer.data?.window.mode === "browser", launched.stdout);
  return { url: answer.data!.url };
}

async function checkEdge(): Promise<void> {
  const { url } = launch();
  // The first page of a new home is the set-up view: its words come from requests that need the session
  const title = await wordsIn("en", FIRST_PAGE_TITLE);
  await readUntil((shown) => says(shown, title));
  await Bun.sleep(5000);
  const settled = readBrowser();
  shot("opened-by-the-program");
  check("the browser shows the page", settled.address.includes(new URL(url).host), `${settled.address} ${settled.error}`);
  check("the code left the address bar", !settled.address.includes("~k="), settled.address);
  check("the page has a session", says(settled, title) && !settled.text.includes(NOTICE), settled.text);

  // The other way round, so that a page without a session is known to be seen by this check
  spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
  const plain = await readUntil((shown) => shown.text.includes(NOTICE));
  shot("opened-without-a-code");
  check("the plain address says to open it from the app", plain.text.includes(NOTICE), `${plain.address} ${plain.text} ${plain.error}`);
}

async function checkSafari(): Promise<void> {
  const recording = await recordLoopback();
  try {
    const { url } = launch();
    const port = Number(new URL(url).port);
    const until = async (isThere: (seen: Exchange[]) => boolean): Promise<Exchange[]> => {
      const deadline = Date.now() + READ_FOR_MILLISECONDS;
      while (!isThere(recording.read(port)) && Date.now() < deadline) await Bun.sleep(2000);
      await Bun.sleep(5000);
      return recording.read(port);
    };
    const isTrade = (one: Exchange) => one.request === "POST /api/session";
    const isAsked = (one: Exchange) => one.request.includes(" /api/") && !isTrade(one);
    const list = (seen: Exchange[]) => [...new Set(seen.map((one) => `${one.request} ${one.hasToken ? "with" : "without"} a session: ${one.status}`))].join("; ");

    const opened = await until((seen) => seen.some((one) => isAsked(one) && one.hasToken));
    shot("opened-by-the-program");
    check("Safari traded the code after the # for a session", opened.filter(isTrade).length === 1 && opened.find(isTrade)!.status === 200, list(opened.filter(isTrade)));
    check("every request after it carries the session and is answered", opened.some(isAsked) && opened.filter(isAsked).every((one) => one.hasToken && one.status < 400), list(opened.filter(isAsked)));

    // The other way round, so that a page without a session is known to be seen by this check
    run("/usr/bin/open", [url]);
    const plain = (await until((seen) => seen.some((one) => isAsked(one) && !one.hasToken))).slice(opened.length);
    shot("opened-without-a-code");
    check("the plain address gets no session and is refused", !plain.some(isTrade) && plain.some((one) => isAsked(one) && !one.hasToken) && plain.filter((one) => isAsked(one) && !one.hasToken).every((one) => one.status === 401), list(plain.filter((one) => !one.hasToken && one.request.includes(" /api/"))));
  } finally {
    recording.stop();
  }
}

try {
  if (value("--languages")) console.log("only the first start in other languages");
  else if (isMac) await checkSafari();
  else await checkEdge();
} finally {
  dock("serve", "--stop");
}
const languages = value("--languages")?.split(",") ?? (isMac ? ["ko-KR=ko", "ja-JP=ja", "zh-Hans-CN=zh-CN"] : []);
for (const language of languages) await checkFirstStartIn(language.split("=")[0]!, language.split("=")[1]!);
console.log(failures === 0 ? "[local-page] all right" : `[local-page] ${failures} wrong`);
process.exit(failures === 0 ? 0 : 1);
