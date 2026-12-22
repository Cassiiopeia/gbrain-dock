// bun on the user's PATH, for the AI tools that start through bun (npm's omp/pi shims run `bun.exe` from PATH).
// gbrain-dock keeps its own bun under <installDir>\bun and finds it through config, so it never needed PATH; omp/pi do.
// When no bun.exe is reachable through PATH, the gbrain-dock-managed folder is appended to the *user* PATH
// (HKCU\Environment\Path) and running programs are told through WM_SETTINGCHANGE. A bun that is already on PATH is
// left alone, setup is idempotent, and uninstall removes only the folder gbrain-dock recorded adding.
// The registry is not covered by --home isolation, so isolated runs only ever plan (same rule as autostart).
// The value is read and written through .NET (PowerShell) rather than reg.exe: reg.exe prints in the OEM code page,
// which would corrupt non-ASCII folders already in the user's PATH when written back, and `setx` cuts at 1024 characters.
// The compiled gbrain-dock.exe linked as bun-embedded\bun.exe acts as bun only with BUN_BE_BUN=1, so that folder is never put on PATH.

import { existsSync, rmSync } from "node:fs";
import { join, win32 } from "node:path";
import type { Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { bunInstallDir, embeddedBunPath } from "./runtime-install.ts";
import { readShellPathRecord } from "./shell-path.ts";
import { hostPlatform } from "./platform.ts";
import { spawnHidden } from "./hidden-process.ts";

export type PathKind = "String" | "ExpandString";

export interface RawPath {
  /** The value as stored (%VARS% not expanded); null when the value does not exist. */
  value: string | null;
  kind: PathKind | null;
}

/** Access to the Path values of the registry; tests pass an in-memory store, the real one is PowerShell. */
export interface PathStore {
  readUser(): Promise<RawPath>;
  readMachine(): Promise<RawPath>;
  writeUser(value: string, kind: PathKind): Promise<void>;
  /** Tells running programs (Explorer, so new terminals) that the environment changed. */
  broadcast(): Promise<void>;
}

export interface BunPathDeps {
  store?: PathStore;
  exists?: (path: string) => boolean;
  platform?: string;
}

export type BunPathReason = "on_path" | "registered" | "needs_entry" | "isolated" | "not_supported" | "embedded_only" | "no_bun";

export interface BunPathPlan {
  /** add: the folder goes onto the user PATH; none: bun is reachable already; skip: gbrain-dock leaves PATH alone (see reason). */
  change: "none" | "add" | "skip";
  reason: BunPathReason;
  /** The gbrain-dock-managed folder that holds (or will hold) bun.exe. */
  dir: string | null;
  /** The bun.exe PATH reaches already. */
  found: string | null;
  detail: string;
  /** not_supported (macOS, Linux): the step the user takes by hand. */
  manual?: string;
}

const PS_ARGS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand"];
const PS_PREAMBLE = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n";

const READ_SCRIPT = `${PS_PREAMBLE}
$hive = if ($env:GBRAIN_DOCK_HIVE -eq 'machine') { [Microsoft.Win32.Registry]::LocalMachine } else { [Microsoft.Win32.Registry]::CurrentUser }
$key = $hive.OpenSubKey($env:GBRAIN_DOCK_KEY)
$result = @{ value = $null; kind = $null }
if ($key -and ($key.GetValueNames() -contains $env:GBRAIN_DOCK_NAME)) {
  $result.value = [string]$key.GetValue($env:GBRAIN_DOCK_NAME, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $result.kind = $key.GetValueKind($env:GBRAIN_DOCK_NAME).ToString()
}
$result | ConvertTo-Json -Compress`;

const WRITE_SCRIPT = `${PS_PREAMBLE}
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$key.SetValue($env:GBRAIN_DOCK_NAME, $env:GBRAIN_DOCK_VALUE, [Microsoft.Win32.RegistryValueKind]$env:GBRAIN_DOCK_KIND)`;

const BROADCAST_SCRIPT = `${PS_PREAMBLE}
Add-Type -Namespace DockNative -Name Broadcast -MemberDefinition '[DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'
$sent = [UIntPtr]::Zero
[void][DockNative.Broadcast]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$sent)`;

async function powershell(script: string, env: Record<string, string>): Promise<string> {
  const argv = ["powershell.exe", ...PS_ARGS, Buffer.from(script, "utf16le").toString("base64")];
  const child = spawnHidden(argv, { env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const code = await child.exited;
  if (code !== 0) throw new Error(`powershell exited with ${code}: ${stderr.trim().split("\n").slice(-2).join(" | ")}`);
  return stdout;
}

const MACHINE_ENV_KEY = "SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment";

async function readValue(hive: "user" | "machine", name: string): Promise<RawPath> {
  const out = await powershell(READ_SCRIPT, { GBRAIN_DOCK_HIVE: hive, GBRAIN_DOCK_KEY: hive === "user" ? "Environment" : MACHINE_ENV_KEY, GBRAIN_DOCK_NAME: name });
  const parsed = JSON.parse(out.trim() || "{}") as { value?: string | null; kind?: string | null };
  return { value: typeof parsed.value === "string" ? parsed.value : null, kind: parsed.kind === "String" ? "String" : parsed.kind === "ExpandString" ? "ExpandString" : null };
}

/** The real registry, through PowerShell. `valueName` is "Path" except in the smoke test of this store. */
export function registryPathStore(valueName = "Path"): PathStore {
  return {
    readUser: () => readValue("user", valueName),
    readMachine: () => readValue("machine", valueName),
    writeUser: async (value, kind) => void (await powershell(WRITE_SCRIPT, { GBRAIN_DOCK_NAME: valueName, GBRAIN_DOCK_VALUE: value, GBRAIN_DOCK_KIND: kind })),
    broadcast: async () => void (await powershell(BROADCAST_SCRIPT, {})),
  };
}

const realStore = registryPathStore();

/** `%NAME%` replaced by the environment's value (case-insensitive name); unknown names stay as they are. */
function expandVars(text: string, env: Record<string, string | undefined>): string {
  const byName = new Map(Object.entries(env).map(([name, value]) => [name.toUpperCase(), value]));
  return text.replace(/%([^%]+)%/g, (whole, name: string) => byName.get(name.toUpperCase()) ?? whole);
}

const dirKey = (dir: string) => win32.normalize(dir).replace(/[\\/]+$/, "").toLowerCase();

/** The folders of a PATH value, trimmed, unquoted and with %VARS% expanded; `raw` keeps the entry as stored. */
function pathEntries(value: string | null, env: Record<string, string | undefined>): { raw: string; dir: string }[] {
  if (!value) return [];
  return value
    .split(";")
    .map((raw) => ({ raw, dir: expandVars(raw.trim().replace(/^"(.*)"$/, "$1"), env) }))
    .filter((entry) => entry.dir.length > 0);
}

function processPath(env: Record<string, string | undefined>): string | null {
  const name = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  return name ? (env[name] ?? null) : null;
}

/** The folder that holds the gbrain-dock-managed release bun, or null (embedded runtime or nothing installed). */
export function managedBunDir(ctx: Ctx, exists: (path: string) => boolean = existsSync): string | null {
  const dir = bunInstallDir(ctx);
  return exists(join(dir, hostPlatform.bunExe)) ? dir : null;
}

/**
 * macOS and Linux: the user PATH is not edited (which shell profile applies is the user's choice). A bun already on PATH is
 * fine; otherwise the plan says so and carries the line to add, which doctor shows.
 */
function unixPathPlan(ctx: Ctx, target: string | null, exists: (path: string) => boolean): BunPathPlan {
  const onPath = (ctx.env.PATH ?? "").split(":").filter(Boolean).map((dir) => join(dir, hostPlatform.bunExe)).find((file) => exists(file));
  if (onPath) return { change: "none", reason: "on_path", dir: target, found: onPath, detail: `bun is on PATH already: ${onPath}` };
  const manual = target ? `add this line to ~/.zprofile (or your shell profile): export PATH="${target}:$PATH"` : "install bun: curl -fsSL https://bun.sh/install | bash";
  return { change: "skip", reason: "not_supported", dir: target, found: null, detail: `bun is not on PATH, so omp/pi cannot start it; gbrain-dock does not edit shell profiles: ${manual}`, manual };
}

/** Where gbrain-dock recorded the folder it added, so uninstall removes exactly that entry. */
export function bunPathRecordPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "bun-path.json");
}

function readRecord(ctx: Pick<Ctx, "stateDir">): string | null {
  const read = readJsonObject(bunPathRecordPath(ctx));
  return read.state === "ok" && typeof read.value.dir === "string" ? read.value.dir : null;
}

/**
 * Decides what to do with PATH. `willInstallBun` is set when the plan is made before bun is downloaded: the folder it
 * will land in is then planned (apply plans again after the install, when the embedded fallback may have been used).
 */
export async function planBunPath(ctx: Ctx, deps: BunPathDeps = {}, opts: { willInstallBun?: boolean } = {}): Promise<BunPathPlan> {
  const exists = deps.exists ?? existsSync;
  const managed = managedBunDir(ctx, exists);
  const target = managed ?? (opts.willInstallBun ? bunInstallDir(ctx) : null);
  if (ctx.isolated) {
    return { change: "skip", reason: "isolated", dir: target, found: null, detail: `isolated (--home) run: the user PATH is shared with the real user, so it is not changed${target ? ` (a real run adds ${target} when no bun is on PATH)` : ""}` };
  }
  if ((deps.platform ?? hostPlatform.id) !== "win32" && !deps.store) {
    const record = readShellPathRecord(ctx);
    if (record) return { change: "none", reason: "registered", dir: target, found: null, detail: `the PATH line for omp/pi is in ${record.file} (added by gbrain-dock)` };
    return unixPathPlan(ctx, target, exists);
  }
  const store = deps.store ?? realStore;
  const [user, machine] = await Promise.all([store.readUser(), store.readMachine()]);
  const folders = [processPath(ctx.env), user.value, machine.value].flatMap((value) => pathEntries(value, ctx.env).map((entry) => entry.dir));
  const foundDir = folders.find((dir) => exists(join(dir, "bun.exe")));
  if (foundDir) {
    const found = join(foundDir, "bun.exe");
    const isOurs = !!target && dirKey(foundDir) === dirKey(target);
    return { change: "none", reason: isOurs ? "registered" : "on_path", dir: target, found, detail: isOurs ? `${found} is on PATH (added by gbrain-dock)` : `bun is on PATH already: ${found}` };
  }
  if (target) return { change: "add", reason: "needs_entry", dir: target, found: null, detail: `add ${target} to the user PATH (HKCU\\Environment\\Path): omp/pi start through bun.exe from PATH` };
  if (exists(embeddedBunPath(ctx))) return { change: "skip", reason: "embedded_only", dir: null, found: null, detail: "bun is not on PATH and gbrain-dock only has the runtime inside gbrain-dock.exe, which works as bun for gbrain-dock alone: install bun for omp/pi (npm install -g bun)" };
  return { change: "skip", reason: "no_bun", dir: null, found: null, detail: "bun is not installed" };
}

export interface BunPathResult {
  changed: boolean;
  detail: string;
}

/** Appends the planned folder to the user PATH. Idempotent: an entry already there is not added twice (or recorded). */
export async function applyBunPath(ctx: Pick<Ctx, "isolated" | "stateDir" | "env" | "now">, plan: BunPathPlan, deps: BunPathDeps = {}): Promise<BunPathResult> {
  if (plan.change !== "add" || !plan.dir) return { changed: false, detail: plan.detail };
  if (ctx.isolated) throw new DockError("isolated_registry", "the user PATH is not changed in an isolated (--home) run: the registry is shared with the real user", "run without --home");
  const store = deps.store ?? realStore;
  const current = await store.readUser();
  const key = dirKey(plan.dir);
  if (pathEntries(current.value, ctx.env).some((entry) => dirKey(entry.dir) === key)) return { changed: false, detail: `${plan.dir} is on the user PATH already` };
  const joined = current.value ? `${current.value.replace(/;+\s*$/, "")};${plan.dir}` : plan.dir;
  await store.writeUser(joined, current.kind ?? "ExpandString");
  writeJsonAtomic(bunPathRecordPath(ctx), { dir: plan.dir, at: ctx.now().toISOString() });
  let note = "";
  try {
    await store.broadcast();
  } catch (e) {
    // The registry is written; programs that start later read it. Only already open windows miss the message.
    note = `; the change broadcast failed (${errorMessage(e)}), so open programs see it after the next sign-in`;
  }
  return { changed: true, detail: `added ${plan.dir} to the user PATH${note}` };
}

/** Uninstall: removes the entry gbrain-dock recorded adding (nothing else) and the record. */
export async function removeBunPath(ctx: Pick<Ctx, "isolated" | "stateDir" | "env">, deps: BunPathDeps = {}): Promise<BunPathResult> {
  const dir = readRecord(ctx);
  if (!dir) return { changed: false, detail: "gbrain-dock added no folder to the user PATH" };
  if (ctx.isolated) throw new DockError("isolated_registry", "the user PATH is not changed in an isolated (--home) run: the registry is shared with the real user", "run without --home");
  if ((deps.platform ?? process.platform) !== "win32" && !deps.store) return { changed: false, detail: "the user PATH is a Windows setting" };
  const store = deps.store ?? realStore;
  const current = await store.readUser();
  const key = dirKey(dir);
  const kept = pathEntries(current.value, ctx.env).filter((entry) => dirKey(entry.dir) !== key);
  const isPresent = kept.length !== pathEntries(current.value, ctx.env).length;
  if (isPresent) {
    await store.writeUser(kept.map((entry) => entry.raw).join(";"), current.kind ?? "ExpandString");
    await store.broadcast().catch(() => {});
  }
  try {
    rmSync(bunPathRecordPath(ctx), { force: true });
  } catch {
    // A record that stays only makes the next uninstall check the PATH once more.
  }
  return { changed: isPresent, detail: isPresent ? `removed ${dir} from the user PATH` : `${dir} was not on the user PATH any more` };
}
