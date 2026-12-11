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

export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const RUN_VALUE = PRODUCT_NAME;

export type RegRunner = (args: string[]) => Promise<{ code: number; stdout: string }>;

export const realReg: RegRunner = async (args) => {
  const child = Bun.spawn(["reg.exe", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true });
  const stdout = await new Response(child.stdout).text();
  await new Response(child.stderr).text();
  return { code: await child.exited, stdout };
};

/** Arguments the sign-in entry passes to gbrain-dock.exe. */
export const AUTOSTART_ARGS = ["serve", "--tray"] as const;

/** The platform whose autostart is used; tests switch it to exercise the macOS path. */
let platform: string = process.platform;
export function setAutostartPlatform(next: string): string {
  const previous = platform;
  platform = next;
  return previous;
}

const isMac = () => platform === "darwin";

/** macOS: the binary inside the app bundle this process runs from, else where the bundle normally lives. */
export function macAppExe(execPath = process.execPath): string {
  if (/\.app\/Contents\/MacOS\/[^/]+$/.test(execPath)) return execPath;
  return `/Applications/${DISPLAY_NAME}.app/Contents/MacOS/${CLI_NAME}`;
}

export function launchAgentPath(ctx: Partial<Pick<Ctx, "home">>): string {
  return nodeJoin(ctx.home ?? homedir(), "Library", "LaunchAgents", `${BUNDLE_ID}.plist`);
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

export function autostartExe(ctx: Pick<Ctx, "installDir">): string {
  if (isMac()) return macAppExe();
  return join(ctx.installDir, "gbrain-dock.exe");
}

/** The Run value: the installed gbrain-dock.exe with `serve --tray`, behind a windowless console host (macOS: the agent's command). */
export function autostartValue(ctx: Pick<Ctx, "installDir"> & Partial<Pick<Ctx, "env">>): string {
  if (isMac()) return `"${autostartExe(ctx)}" ${AUTOSTART_ARGS.join(" ")}`;
  const systemRoot = ctx.env?.SystemRoot || ctx.env?.SYSTEMROOT || process.env.SystemRoot || "C:\\Windows";
  return `"${join(systemRoot, "System32", "conhost.exe")}" --headless "${autostartExe(ctx)}" ${AUTOSTART_ARGS.join(" ")}`;
}

/** Current Run value, or null when unset. Isolated runs report null without reading the real registry. */
export async function readAutostart(ctx: Pick<Ctx, "isolated"> & Partial<Pick<Ctx, "home">>, reg: RegRunner = realReg): Promise<string | null> {
  if (ctx.isolated) return null;
  if (isMac() && reg === realReg) {
    const file = launchAgentPath(ctx);
    return existsSync(file) ? launchAgentCommand(readFileSync(file, "utf8")) : null;
  }
  if (reg === realReg && process.platform !== "win32") return null;
  const query = await reg(["query", RUN_KEY, "/v", RUN_VALUE]);
  if (query.code !== 0) return null;
  const match = query.stdout.match(new RegExp(`${RUN_VALUE}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)`));
  return match ? match[1].trim() : null;
}

/** True when the Run value is exactly this install's value. */
export async function isAutostartEnabled(ctx: Pick<Ctx, "isolated" | "installDir"> & Partial<Pick<Ctx, "env">>, reg: RegRunner = realReg): Promise<boolean> {
  return (await readAutostart(ctx, reg)) === autostartValue(ctx);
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
}

export async function planAutostart(ctx: Pick<Ctx, "isolated" | "installDir"> & Partial<Pick<Ctx, "env">>, enable: boolean, reg: RegRunner = realReg): Promise<AutostartPlan> {
  const current = await readAutostart(ctx, reg);
  const desired = enable ? autostartValue(ctx) : null;
  const change = enable ? (current === desired ? "none" : "set") : current === null ? "none" : "delete";
  if (isMac() && reg === realReg) {
    const file = launchAgentPath(ctx as Partial<Pick<Ctx, "home">>);
    const macCommand = change === "set" ? `write ${file} (runs ${desired} at login)` : change === "delete" ? `rm ${file}` : null;
    return { where: file, enable, current, desired, change, command: macCommand };
  }
  const command =
    change === "set" ? `reg add "${RUN_KEY}" /v ${RUN_VALUE} /t REG_SZ /d "${desired!.replace(/"/g, '\\"')}" /f` : change === "delete" ? `reg delete "${RUN_KEY}" /v ${RUN_VALUE} /f` : null;
  return { where: `HKCU Run value ${RUN_VALUE}`, enable, current, desired, change, command };
}

export async function applyAutostart(ctx: Pick<Ctx, "isolated">, plan: AutostartPlan, reg: RegRunner = realReg): Promise<void> {
  if (plan.change === "none") return;
  if (ctx.isolated) throw new DockError("isolated_registry", "autostart is not applied in an isolated (--home) run: the registry is shared with the real user", "run without --home to change autostart");
  if (isMac() && reg === realReg) {
    const file = plan.where;
    if (plan.change === "delete") {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(nodeJoin(file, ".."), { recursive: true });
    const stateDir = (ctx as Partial<Pick<Ctx, "stateDir">>).stateDir ?? nodeJoin(homedir(), STATE_DIR_NAME);
    writeFileSync(file, launchAgentPlist(macAppExe(), nodeJoin(stateDir, "logs")));
    return;
  }
  if (reg === realReg && process.platform !== "win32") throw new DockError("unsupported_platform", "autostart works on Windows and macOS");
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
export async function setAutostart(ctx: AutostartCtx, enable: boolean, reg: RegRunner = realReg, by: AutostartDecider = "user"): Promise<AutostartPlan> {
  const plan = await planAutostart(ctx, enable, reg);
  await applyAutostart(ctx, plan, reg);
  recordAutostartChoice(ctx, enable, by);
  return plan;
}

export interface DefaultAutostartResult {
  /** applied: the default was just registered; kept: a recorded choice wins; skipped: nothing was read or written. */
  outcome: "applied" | "kept" | "skipped";
  enabled: boolean;
  reason?: "isolated" | "not_windows" | "not_installed" | "failed";
  error?: string;
}

/**
 * First run turns sign-in start on unless a choice is already recorded. Never throws: a failure only means the default
 * is tried again on the next start. Isolated runs, non-Windows hosts and a missing installed gbrain-dock.exe are skipped.
 */
export async function ensureDefaultAutostart(ctx: AutostartCtx, deps: { reg?: RegRunner; exeExists?: (path: string) => boolean; platform?: string } = {}): Promise<DefaultAutostartResult> {
  const reg = deps.reg ?? realReg;
  if (ctx.isolated) return { outcome: "skipped", enabled: false, reason: "isolated" };
  const os = deps.platform ?? platform;
  if (!deps.reg && os !== "win32" && os !== "darwin") return { outcome: "skipped", enabled: false, reason: "not_windows" };
  const choice = readAutostartChoice(ctx);
  if (choice) return { outcome: "kept", enabled: await isAutostartEnabled(ctx, reg) };
  if (!(deps.exeExists ?? existsSync)(autostartExe(ctx))) return { outcome: "skipped", enabled: false, reason: "not_installed" };
  try {
    await setAutostart(ctx, true, reg, "default");
    return { outcome: "applied", enabled: true };
  } catch (error) {
    // The launcher must still open the UI; the default is retried on the next start because nothing was recorded.
    return { outcome: "skipped", enabled: false, reason: "failed", error: errorMessage(error) };
  }
}
