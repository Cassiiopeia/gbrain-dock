// Whether only an administrator can change the machine settings file. Anything that cannot be checked is not trusted.

import { lstatSync } from "node:fs";
import { dirname } from "node:path";
import { spawnHiddenSync } from "./hidden-process.ts";

// Windows: SYSTEM, Administrators, TrustedInstaller
const ADMIN_SIDS = ["S-1-5-18", "S-1-5-32-544", "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"];
// File: any write, delete or permission change, plus the generic write and all rights
const FILE_WRITE_RIGHTS = 0x500d0156;
// Folder: only what can replace the file (ProgramData lets every user create new files next to it)
const FOLDER_REPLACE_RIGHTS = 0x100d0040;

const WINDOWS_ACL_SCRIPT = `$ErrorActionPreference='Stop'
foreach ($t in @(@($env:GBD_ADMIN_FILE, ${FILE_WRITE_RIGHTS}), @($env:GBD_ADMIN_DIR, ${FOLDER_REPLACE_RIGHTS}))) {
  $acl = Get-Acl -LiteralPath $t[0]
  'O ' + $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
  $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) |
    Where-Object { $_.AccessControlType -eq 'Allow' -and -not ($_.PropagationFlags -band 2) -and ([int]$_.FileSystemRights -band $t[1]) -ne 0 } |
    ForEach-Object { 'W ' + $_.IdentityReference.Value }
}`;

// Windows result by file change stamp: an ACL change moves ctime
const windowsResults = new Map<string, boolean>();

function isWindowsAdminOnly(file: string, env: Record<string, string | undefined>): boolean {
  const stat = lstatSync(file);
  const stamp = `${file}:${stat.ctimeMs}:${stat.size}`;
  const known = windowsResults.get(stamp);
  if (known !== undefined) return known;
  const result = spawnHiddenSync(["powershell", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_ACL_SCRIPT], {
    env: { ...env, GBD_ADMIN_FILE: file, GBD_ADMIN_DIR: dirname(file) },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  });
  const lines = (result.stdout?.toString() ?? "").split(/\r?\n/).filter(Boolean);
  const isTrusted = result.exitCode === 0 && lines.length > 0 && lines.every((line) => ADMIN_SIDS.includes(line.slice(2).trim()));
  windowsResults.set(stamp, isTrusted);
  return isTrusted;
}

// macOS and Linux: file and folder owned by root, not a link, not writable by group or others
function isRootOnly(file: string): boolean {
  return [file, dirname(file)].every((path) => {
    const stat = lstatSync(path);
    return !stat.isSymbolicLink() && stat.uid === 0 && (stat.mode & 0o022) === 0;
  });
}

export function isAdminOnlyFile(file: string, env: Record<string, string | undefined>, platform: string = process.platform): boolean {
  try {
    return platform === "win32" ? isWindowsAdminOnly(file, env) : isRootOnly(file);
  } catch {
    // Unreadable owner or permissions: not trusted
    return false;
  }
}
