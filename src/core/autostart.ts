// Sign-in autostart.
// Windows: HKCU\Software\Microsoft\Windows\CurrentVersion\Run value <PRODUCT_NAME>. The value starts gbrain-dock.exe through
// `conhost.exe --headless` so the console program opens no window at sign-in (--windows-hide-console at build time
// would also hide CLI output in a terminal).
// macOS: a LaunchAgent, ~/Library/LaunchAgents/<BUNDLE_ID>.plist, running the gbrain-dock binary inside the app bundle with
// `serve --tray` at login (RunAtLoad). It is not loaded right away: the running app already serves.
// Neither is covered by --home isolation, so isolated runs only ever plan.

// The Run value is a Windows command line, so it is built with Windows path rules on every platform.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join as nodeJoin, win32 } from "node:path";
const { join } = win32;
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { BUNDLE_ID, CLI_NAME, DISPLAY_NAME, PRODUCT_NAME, STATE_DIR_NAME } from "./product.ts";
import { hostPlatform, type Platform } from "./platform.ts";
import { spawnHidden } from "./hidden-process.ts";

export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const RUN_VALUE = PRODUCT_NAME;

export type RegRunner = (args: string[]) => Promise<{ code: number; stdout: string }>;

export const realReg: RegRunner = async (args) => {
  const child = spawnHidden(["reg.exe", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const stdout = await new Response(child.stdout).text();
  await new Response(child.stderr).text();
  return { code: await child.exited, stdout };
};

/** Arguments the sign-in entry passes to gbrain-dock.exe. */
export const AUTOSTART_ARGS = ["serve", "--tray"] as const;

/** macOS: the binary inside the app bundle this process runs from, else where the bundle normally lives. */
export function macAppExe(execPath = process.execPath): string {
  if (/\.app\/Contents\/MacOS\/[^/]+$/.test(execPath)) return execPath;
  return `/Applications/${DISPLAY_NAME}.app/Contents/MacOS/${CLI_NAME}`;
}

export function launchAgentPath(ctx: Partial<Pick<Ctx, "home">>): string {
  return nodeJoin(ctx.home ?? homedir(), "Library", "LaunchAgents", `${BUNDLE_ID}.plist`);
}

/** The sign-in entry as this system names it: the Run key and value, or the LaunchAgent file and label. */
export function autostartEntry(ctx: Partial<Pick<Ctx, "home">>, platform: Platform = hostPlatform): { key: string; value: string } {
  return platform.isMac ? { key: launchAgentPath(ctx), value: BUNDLE_ID } : { key: RUN_KEY, value: RUN_VALUE };
}

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The LaunchAgent document for a binary: runs `serve --tray` once at login, output to the state folder's logs. */
export function launchAgentPlist(exe: string, logDir: string): string {
  const args = [exe, ...AUTOSTART_ARGS].map((arg) => `    <string>${xml(arg)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(BUNDLE_ID)}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xml(nodeJoin(logDir, "launchagent.log"))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(nodeJoin(logDir, "launchagent.log"))}</string>
</dict>
</plist>
`;
}

/** The command a LaunchAgent runs, in the same quoted form as the Windows Run value. */
function launchAgentCommand(plist: string): string | null {
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist);
  if (!array) return null;
  const args = [...array[1].matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  if (!args.length) return null;
  return `"${args[0]}" ${args.slice(1).join(" ")}`;
}

export function autostartExe(ctx: Pick<Ctx, "installDir">, platform: Platform = hostPlatform, execPath: string = process.execPath): string {
  if (platform.isMac) return macAppExe(execPath);
  return join(ctx.installDir, platform.appExe);
}

/** The Run value: the installed gbrain-dock.exe with `serve --tray`, behind a windowless console host (macOS: the agent's command). */
export function autostartValue(ctx: Pick<Ctx, "installDir"> & Partial<Pick<Ctx, "env">>, platform: Platform = hostPlatform): string {
  if (platform.isMac) return `"${autostartExe(ctx, platform)}" ${AUTOSTART_ARGS.join(" ")}`;
  const systemRoot = ctx.env?.SystemRoot || ctx.env?.SYSTEMROOT || process.env.SystemRoot || "C:\\Windows";
  return `"${join(systemRoot, "System32", "conhost.exe")}" --headless "${autostartExe(ctx, platform)}" ${AUTOSTART_ARGS.join(" ")}`;
}

/** Current Run value, or null when unset. Isolated runs report null without reading the real registry. */
export async function readAutostart(ctx: Pick<Ctx, "isolated"> & Partial<Pick<Ctx, "home">>, reg: RegRunner = realReg, platform: Platform = hostPlatform): Promise<string | null> {
  if (ctx.isolated) return null;
  if (platform.isMac && reg === realReg) {
    const file = launchAgentPath(ctx);
    return existsSync(file) ? launchAgentCommand(readFileSync(file, "utf8")) : null;
  }
  if (reg === realReg && !platform.isWindows) return null;
  const query = await reg(["query", RUN_KEY, "/v", RUN_VALUE]);
  if (query.code !== 0) return null;
  const match = query.stdout.match(new RegExp(`${RUN_VALUE}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)`));
  return match ? match[1].trim() : null;
}

/** True when the Run value is exactly this install's value. */
export async function isAutostartEnabled(ctx: Pick<Ctx, "isolated" | "installDir"> & Partial<Pick<Ctx, "env" | "home">>, reg: RegRunner = realReg, platform: Platform = hostPlatform): Promise<boolean> {
  return (await readAutostart(ctx, reg, platform)) === autostartValue(ctx, platform);
}

export interface AutostartPlan {
  /** Where the entry lives: the Run key value, or the LaunchAgent file. */
  where: string;
  enable: boolean;
  current: string | null;
  desired: string | null;
  change: "none" | "set" | "delete";
  /** The equivalent reg.exe command line. */
  command: string | null;
  /** Why the entry cannot be registered (macOS: the app is not in an Applications folder); applying it is refused. */
  blocked: string | null;
}

export async function planAutostart(ctx: Pick<Ctx, "isolated" | "installDir"> & Partial<Pick<Ctx, "env" | "home">>, enable: boolean, reg: RegRunner = realReg, platform: Platform = hostPlatform): Promise<AutostartPlan> {
  const current = await readAutostart(ctx, reg, platform);
  const desired = enable ? autostartValue(ctx, platform) : null;
  const change = enable ? (current === desired ? "none" : "set") : current === null ? "none" : "delete";
  if (platform.isMac && reg === realReg) {
    const file = launchAgentPath(ctx);
    const location = enable ? platform.autostart.checkLocation(macAppExe(), ctx.home ?? homedir()) : { ok: true as const };
    const macCommand = change === "set" ? `write ${file} (runs ${desired} at login)` : change === "delete" ? `rm ${file}` : null;
    return { where: file, enable, current, desired, change, command: macCommand, blocked: location.ok ? null : location.message };
  }
  const command =
    change === "set" ? `reg add "${RUN_KEY}" /v ${RUN_VALUE} /t REG_SZ /d "${desired!.replace(/"/g, '\\"')}" /f` : change === "delete" ? `reg delete "${RUN_KEY}" /v ${RUN_VALUE} /f` : null;
  return { where: `HKCU Run value ${RUN_VALUE}`, enable, current, desired, change, command, blocked: null };
}

export async function applyAutostart(ctx: Pick<Ctx, "isolated">, plan: AutostartPlan, reg: RegRunner = realReg, platform: Platform = hostPlatform): Promise<void> {
  if (plan.change === "none") return;
  if (ctx.isolated) throw new DockError("isolated_registry", "autostart is not applied in an isolated (--home) run: the sign-in entry is shared with the real user", "run without --home to change autostart");
  if (platform.isMac && reg === realReg) {
    const file = plan.where;
    if (plan.change === "delete") {
      rmSync(file, { force: true });
      return;
    }
    if (plan.blocked) throw new DockError("autostart_location", plan.blocked, "move the app into /Applications (or ~/Applications), start it from there, then run gbrain-dock autostart on --apply");
    mkdirSync(nodeJoin(file, ".."), { recursive: true });
    const stateDir = (ctx as Partial<Pick<Ctx, "stateDir">>).stateDir ?? nodeJoin(homedir(), STATE_DIR_NAME);
    writeFileSync(file, launchAgentPlist(macAppExe(), nodeJoin(stateDir, "logs")));
    return;
  }
  if (reg === realReg && !platform.isWindows) throw new DockError("unsupported_platform", "autostart works on Windows and macOS");
  const regOutput = plan.change === "set" ? await reg(["add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", plan.desired!, "/f"]) : await reg(["delete", RUN_KEY, "/v", RUN_VALUE, "/f"]);
  if (regOutput.code !== 0) throw new DockError("registry_failed", `reg.exe exited with ${regOutput.code}`);
}

/** Who last decided the sign-in setting: the user (command, web UI, tray, installer flag) or the first-run default. */
export type AutostartDecider = "user" | "default";

export interface AutostartChoice {
  enabled: boolean;
  by: AutostartDecider;
  at: string;
}

/** The recorded choice lives next to config.json so the first-run default never overrides a later "off". */
export function autostartChoicePath(ctx: Pick<Ctx, "stateDir">): string {
  return nodeJoin(ctx.stateDir, "autostart.json");
}

export function readAutostartChoice(ctx: Pick<Ctx, "stateDir">): AutostartChoice | null {
  const read = readJsonObject(autostartChoicePath(ctx));
  if (read.state !== "ok" || typeof read.value.enabled !== "boolean") return null;
  return { enabled: read.value.enabled, by: read.value.by === "default" ? "default" : "user", at: typeof read.value.at === "string" ? read.value.at : "" };
}

function recordAutostartChoice(ctx: Pick<Ctx, "stateDir" | "now">, enabled: boolean, by: AutostartDecider): void {
  writeJsonAtomic(autostartChoicePath(ctx), { enabled, by, at: ctx.now().toISOString() });
}

type AutostartCtx = Pick<Ctx, "isolated" | "installDir" | "stateDir" | "now"> & Partial<Pick<Ctx, "env">>;

/** Turns sign-in start on or off and records the choice; the one entry point for the command, web UI, tray and installer. */
export async function setAutostart(ctx: AutostartCtx, enable: boolean, reg: RegRunner = realReg, by: AutostartDecider = "user", platform: Platform = hostPlatform): Promise<AutostartPlan> {
  const plan = await planAutostart(ctx, enable, reg, platform);
  await applyAutostart(ctx, plan, reg, platform);
  recordAutostartChoice(ctx, enable, by);
  return plan;
}

export interface DefaultAutostartResult {
  /** applied: the default was just registered; kept: a recorded choice wins; skipped: nothing was read or written. */
  outcome: "applied" | "kept" | "skipped";
  enabled: boolean;
  /** bad_location: the macOS app runs from a disk image or a Gatekeeper temporary copy; a later start from /Applications registers it. */
  reason?: "isolated" | "not_windows" | "not_installed" | "bad_location" | "failed";
  error?: string;
}

/**
 * First run turns sign-in start on unless a choice is already recorded. Never throws: a failure only means the default
 * is tried again on the next start. Isolated runs, unsupported hosts, an app outside /Applications (macOS) and a missing
 * installed executable are skipped.
 */
export async function ensureDefaultAutostart(ctx: AutostartCtx, deps: { reg?: RegRunner; exeExists?: (path: string) => boolean; platform?: Platform; execPath?: string } = {}): Promise<DefaultAutostartResult> {
  const reg = deps.reg ?? realReg;
  const platform = deps.platform ?? hostPlatform;
  if (ctx.isolated) return { outcome: "skipped", enabled: false, reason: "isolated" };
  if (!deps.reg && platform.autostart.kind === "none") return { outcome: "skipped", enabled: false, reason: "not_windows" };
  const choice = readAutostartChoice(ctx);
  if (choice) return { outcome: "kept", enabled: await isAutostartEnabled(ctx, reg, platform) };
  const exe = autostartExe(ctx, platform, deps.execPath);
  const location = platform.autostart.checkLocation(exe, (ctx as Partial<Pick<Ctx, "home">>).home ?? homedir());
  if (!location.ok) return { outcome: "skipped", enabled: false, reason: "bad_location", error: location.message };
  if (!(deps.exeExists ?? existsSync)(exe)) return { outcome: "skipped", enabled: false, reason: "not_installed" };
  try {
    await setAutostart(ctx, true, reg, "default");
    return { outcome: "applied", enabled: true };
  } catch (error) {
    // The launcher must still open the UI; the default is retried on the next start because nothing was recorded.
    return { outcome: "skipped", enabled: false, reason: "failed", error: errorMessage(error) };
  }
}
