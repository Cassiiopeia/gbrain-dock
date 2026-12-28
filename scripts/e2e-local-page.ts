// Opens the local page the way a person's double-click does, through the system's default browser, and reads what that
// browser then shows: the part of the address after the "#" carries the one-time code, so a browser that is started
// without it leaves the person with no way in.
//
//   bun scripts/e2e-local-page.ts --exe dist/gbrain-dock [--shots <folder>]
//
// On macOS it then changes the computer's language and starts with a new home each time: the first page has to follow it.
// It needs a signed-in desktop, leaves browser tabs open and the language changed: for a CI runner, not for the computer you work on.

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const value = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const exe = resolve(value("--exe") ?? "dist/gbrain-dock");
const shots = value("--shots") ? resolve(value("--shots")!) : null;
const newHome = () => mkdtempSync(join(realpathSync(tmpdir()), "local-page-"));
const isMac = process.platform === "darwin";
const NOTICE = "Open this page from the app";
const FIRST_PAGE_TITLE = "firstSetup.welcomeTitle";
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

/**
 * Safari's window as a screen reader gets it. Asking Safari itself puts up a permission question that nobody answers on
 * a runner; asking System Events is already allowed there.
 */
const READ_SAFARI = `
const window = Application("System Events").processes.byName("Safari").windows[0];
const words = [];
let address = "";
function walk(element, isInPage, depth) {
  if (depth > 40) return;
  const roles = element.uiElements.role();
  const values = isInPage ? element.uiElements.value() : [];
  roles.forEach((role, i) => {
    const child = element.uiElements[i];
    if (role === "AXWebArea" && !isInPage) {
      address = String(child.attributes.byName("AXURL").value());
      walk(child, true, depth + 1);
    } else if (role === "AXStaticText") {
      if (isInPage) words.push(values[i]);
    } else if (isInPage || ["AXGroup", "AXSplitGroup", "AXTabGroup", "AXScrollArea"].includes(role)) walk(child, isInPage, depth + 1);
  });
}
walk(window, false, 0);
JSON.stringify({ address, text: words.join(" ") });`;

/** The address bar and the words on the page, read from the browser window itself. */
function readBrowser(): Shown {
  if (isMac) {
    const read = run("osascript", ["-l", "JavaScript", "-e", READ_SAFARI]);
    return { address: "", text: "", ...(read.text.startsWith("{") ? JSON.parse(read.text) : {}), error: read.error };
  }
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

const titleIn = async (locale: string): Promise<string> => (await Bun.file(join(import.meta.dir, "..", "assets", "ui", "locales", `${locale}.json`)).json())[FIRST_PAGE_TITLE];
/** Line breaks fall differently in a page's text than in the locale file. */
const says = (shown: Shown, words: string) => shown.text.replace(/\s+/g, "").includes(words.replace(/\s+/g, ""));

/** The computer's language, as the first entry of the list in System Settings, and what the first page then says. */
async function checkFirstStartIn(systemLanguage: string, locale: string): Promise<void> {
  run("defaults", ["write", "-g", "AppleLanguages", "-array", systemLanguage]);
  home = newHome();
  dock("launch");
  const title = await titleIn(locale);
  const shown = await readUntil((page) => says(page, title));
  shot(`first-start-${locale}`);
  check(`first start on a ${systemLanguage} computer is in ${locale}`, says(shown, title), `${shown.text} ${shown.error}`);
  dock("serve", "--stop");
}

if (isMac) {
  // DIAGNOSTIC: does this machine's Safari draw any page, and what does a screen reader get of it
  const plain = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<h1>A plain page</h1><p>some words</p>", { headers: { "content-type": "text/html" } }) });
  run("/usr/bin/open", [`http://127.0.0.1:${plain.port}/`]);
  await Bun.sleep(15_000);
  shot("plain-page");
  const tree = `const out=[];function w(e,d){if(d>14||out.length>150)return;let n=0;try{n=e.uiElements.length}catch(x){out.push("  ".repeat(d)+"ERR "+x);return}for(let i=0;i<n;i++){const c=e.uiElements[i];let r="?",v="";try{r=c.role()}catch(x){r="ERR"}try{v=String(c.value()).slice(0,40)}catch(x){}out.push("  ".repeat(d)+r+" "+v);w(c,d+1)}}const p=Application("System Events").processes.byName("Safari");out.push("windows "+p.windows.length);w(p.windows[0],1);out.join("\\n")`;
  const read = run("osascript", ["-l", "JavaScript", "-e", tree]);
  console.log(`plain page tree:\n${read.text}\n${read.error}`);
  console.log(run("system_profiler", ["SPDisplaysDataType"]).text);
  console.log(run("sw_vers", []).text, run("defaults", ["read", "/Applications/Safari.app/Contents/Info", "CFBundleShortVersionString"]).text);
  plain.stop(true);
}
try {
  const launched = dock("launch");
  const answer = JSON.parse(launched.stdout) as { ok: boolean; data?: { url: string; window: { mode: string } } };
  check("launch opened the default browser", answer.data?.window.mode === "browser", launched.stdout);
  const url = answer.data!.url;

  // The first page of a new home is the set-up view: its words come from requests that need the session
  const title = await titleIn("en");
  await readUntil((shown) => says(shown, title));
  await Bun.sleep(5000);
  const settled = readBrowser();
  shot("opened-by-the-program");
  check("the browser shows the page", settled.address.includes(new URL(url).host), `${settled.address} ${settled.error}`);
  check("the code left the address bar", !settled.address.includes("~k="), settled.address);
  check("the page has a session", says(settled, title) && !settled.text.includes(NOTICE), settled.text);

  // The other way round, so that a page without a session is known to be seen by this check
  if (isMac) run("/usr/bin/open", [url]);
  else spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
  const plain = await readUntil((shown) => shown.text.includes(NOTICE));
  shot("opened-without-a-code");
  check("the plain address says to open it from the app", plain.text.includes(NOTICE), `${plain.address} ${plain.text} ${plain.error}`);
} finally {
  dock("serve", "--stop");
}
if (isMac) for (const [systemLanguage, locale] of [["ko-KR", "ko"], ["ja-JP", "ja"], ["zh-Hans-CN", "zh-CN"]]) await checkFirstStartIn(systemLanguage, locale);
console.log(failures === 0 ? "[local-page] all right" : `[local-page] ${failures} wrong`);
process.exit(failures === 0 ? 0 : 1);
