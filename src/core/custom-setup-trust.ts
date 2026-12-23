// Whether only a system account (root, or Windows Administrators and SYSTEM) can change the custom setup file. A file that could not be checked is not used either.

import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnHiddenSync } from "./hidden-process.ts";

// Windows: SYSTEM, Administrators, TrustedInstaller
const ADMIN_SIDS = ["S-1-5-18", "S-1-5-32-544", "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"];
// File: any write, delete or permission change, plus the generic write and all rights
const FILE_WRITE_RIGHTS = 0x500d0156;
// Folder: only what can replace the file (ProgramData lets every user create new files next to it)
const FOLDER_REPLACE_RIGHTS = 0x100d0040;

const WINDOWS_ACL_SCRIPT = `$ErrorActionPreference='Stop'
foreach ($t in @(@($env:GBD_SETUP_FILE, ${FILE_WRITE_RIGHTS}), @($env:GBD_SETUP_DIR, ${FOLDER_REPLACE_RIGHTS}))) {
  $acl = Get-Acl -LiteralPath $t[0]
  'O ' + $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
  $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) |
    Where-Object { $_.AccessControlType -eq 'Allow' -and -not ($_.PropagationFlags -band 2) -and ([int]$_.FileSystemRights -band $t[1]) -ne 0 } |
    ForEach-Object { 'W ' + $_.IdentityReference.Value }
}`;

/** open: an ordinary user can change it. unchecked: the check itself did not finish, tried again after a pause */
export type CustomSetupFileTrust = "protected" | "open" | "unchecked";

export interface TrustCheckDeps {
  platform?: string;
  run?: typeof spawnHiddenSync;
  now?: () => number;
}

const CHECK_TIMEOUT_MS = 20_000;
// After a failed check config loads do not each wait for another one
const RETRY_AFTER_MS = 30_000;

// Windows: completed checks by file, valid while the change stamp holds; failed ones by the time they ended
const completedChecks = new Map<string, { stamp: string; trust: CustomSetupFileTrust }>();
const failedAt = new Map<string, number>();

// The system's own copy, never one found on PATH
const powershellPath = (env: Record<string, string | undefined>): string =>
  join(env.SystemRoot || env.SYSTEMROOT || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

// A module path inherited from PowerShell 7 stops Windows PowerShell from loading Get-Acl
function childEnv(env: Record<string, string | undefined>, file: string): Record<string, string | undefined> {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
  return { ...kept, GBD_SETUP_FILE: file, GBD_SETUP_DIR: dirname(file) };
}

/** Owner and writer SIDs of file and folder > trust; null when the check did not finish */
function readWindowsAcl(file: string, env: Record<string, string | undefined>, run: typeof spawnHiddenSync): CustomSetupFileTrust | null {
  let result: ReturnType<typeof spawnHiddenSync>;
  try {
    result = run([powershellPath(env), "-NoProfile", "-NonInteractive", "-Command", WINDOWS_ACL_SCRIPT], { env: childEnv(env, file), stdout: "pipe", stderr: "pipe", timeout: CHECK_TIMEOUT_MS });
  } catch {
    // PowerShell could not be started: an unfinished check like a time-out
    return null;
  }
  const lines = (result.stdout?.toString() ?? "").split(/\r?\n/).filter(Boolean);
  // One owner line each for the file and the folder
  if (result.exitCode !== 0 || lines.filter((line) => line.startsWith("O ")).length !== 2) return null;
  return lines.every((line) => ADMIN_SIDS.includes(line.slice(2).trim())) ? "protected" : "open";
}

function windowsTrust(file: string, env: Record<string, string | undefined>, run: typeof spawnHiddenSync, now: () => number): CustomSetupFileTrust {
  // Both change times: a loosened folder permission is noticed while running
  const stat = lstatSync(file);
  const stamp = `${stat.ctimeMs}:${stat.size}:${lstatSync(dirname(file)).ctimeMs}`;
  const known = completedChecks.get(file);
  if (known?.stamp === stamp) return known.trust;
  const lastFailure = failedAt.get(file);
  if (lastFailure !== undefined && now() - lastFailure < RETRY_AFTER_MS) return "unchecked";
  const trust = readWindowsAcl(file, env, run);
  if (!trust) {
    failedAt.set(file, now());
    return "unchecked";
  }
  failedAt.delete(file);
  completedChecks.set(file, { stamp, trust });
  return trust;
}

// macOS and Linux: file and folder owned by root, not a link, not writable by group or others
function isRootOnly(file: string): boolean {
  return [file, dirname(file)].every((path) => {
    const stat = lstatSync(path);
    return !stat.isSymbolicLink() && stat.uid === 0 && (stat.mode & 0o022) === 0;
  });
}

export function customSetupFileTrust(file: string, env: Record<string, string | undefined>, deps: TrustCheckDeps = {}): CustomSetupFileTrust {
  try {
    if ((deps.platform ?? process.platform) === "win32") return windowsTrust(file, env, deps.run ?? spawnHiddenSync, deps.now ?? Date.now);
    return isRootOnly(file) ? "protected" : "open";
  } catch {
    // Unreadable file or a check that could not start
    return "unchecked";
  }
}
