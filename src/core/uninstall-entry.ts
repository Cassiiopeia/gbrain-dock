// The Windows "Apps & features" / Control Panel entry of the installed gbrain-dock:
// HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<PRODUCT_NAME> (current user only, no admin rights).
// It is written at every start of the installed gbrain-dock, so an update also refreshes the shown version.

import { win32 } from "node:path";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { realReg, type RegRunner } from "./autostart.ts";
import { DISPLAY_NAME, exeName, GITHUB_REPO, PRODUCT_NAME } from "./product.ts";
import { pathBytesAsync } from "./storage-sizes.ts";

export const UNINSTALL_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${PRODUCT_NAME}`;


/** The values shown in the list, with the command the Uninstall button runs (the installed gbrain-dock.exe itself). */
export function uninstallValues(ctx: Pick<Ctx, "installDir">, version: string, sizeKilobytes = 0): [name: string, type: "REG_SZ" | "REG_DWORD", data: string][] {
  const exe = win32.join(ctx.installDir, exeName("win32"));
  return [
    ["DisplayName", "REG_SZ", DISPLAY_NAME],
    ["DisplayVersion", "REG_SZ", version],
    ["Publisher", "REG_SZ", GITHUB_REPO.split("/")[0]!],
    ["InstallLocation", "REG_SZ", win32.join(ctx.installDir)],
    ["DisplayIcon", "REG_SZ", exe],
    ["UninstallString", "REG_SZ", `"${exe}" uninstall --apply --ask`],
    // Silent removal (no window): the program only, every data folder stays.
    ["QuietUninstallString", "REG_SZ", `"${exe}" uninstall --apply`],
    // Size shown in the list, in KB.
    ["EstimatedSize", "REG_DWORD", String(sizeKilobytes)],
    ["NoModify", "REG_DWORD", "1"],
    ["NoRepair", "REG_DWORD", "1"],
  ];
}

/** Writes (or refreshes) the entry. Never throws: a failure only means the entry is tried again at the next start. */
export async function registerUninstallEntry(ctx: Pick<Ctx, "isolated" | "installDir">, version: string, opts: { reg?: RegRunner; platform?: string } = {}): Promise<{ ok: boolean; error?: string }> {
  if (ctx.isolated || (opts.platform ?? process.platform) !== "win32") return { ok: false, error: "skipped" };
  const reg = opts.reg ?? realReg;
  try {
    const bytes = (await pathBytesAsync(ctx.installDir)) ?? 0;
    for (const [name, type, data] of uninstallValues(ctx, version, Math.ceil(bytes / 1024))) {
      const out = await reg(["add", UNINSTALL_KEY, "/v", name, "/t", type, "/d", data, "/f"]);
      if (out.code !== 0) return { ok: false, error: `reg add ${name} exited with ${out.code}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function removeUninstallEntry(ctx: Pick<Ctx, "isolated">, opts: { reg?: RegRunner; platform?: string } = {}): Promise<boolean> {
  if (ctx.isolated || (opts.platform ?? process.platform) !== "win32") return false;
  const out = await (opts.reg ?? realReg)(["delete", UNINSTALL_KEY, "/f"]);
  return out.code === 0;
}

