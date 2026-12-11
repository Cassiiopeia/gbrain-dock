// Is the Microsoft Edge WebView2 Runtime installed? Microsoft's documented check: the EdgeUpdate client entry of the
// runtime (HKLM 64-bit view, HKLM 32-bit view, HKCU for a per-user install) holds its version in "pv".

import { realReg, type RegRunner } from "../../core/autostart.ts";

const RUNTIME_CLIENT = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
const RUNTIME_KEYS = [
  `HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\${RUNTIME_CLIENT}`,
  `HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\${RUNTIME_CLIENT}`,
  `HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\${RUNTIME_CLIENT}`,
];

export interface WebviewRuntime {
  /** "unknown": reg.exe could not be run or read, so nothing is claimed. */
  state: "present" | "missing" | "unknown";
  version: string | null;
}

/** The registry's answer for one key: its version, null when the entry is absent or "0.0.0.0" (uninstalled). */
async function versionAt(reg: RegRunner, key: string): Promise<string | null> {
  const { code, stdout } = await reg(["query", key, "/v", "pv"]);
  if (code !== 0) return null;
  const version = /\bpv\s+REG_SZ\s+(\S+)/i.exec(stdout)?.[1] ?? null;
  return version && version !== "0.0.0.0" ? version : null;
}

export async function webviewRuntime(reg: RegRunner = realReg, platform: string = process.platform): Promise<WebviewRuntime> {
  if (platform !== "win32") return { state: "unknown", version: null };
  try {
    for (const key of RUNTIME_KEYS) {
      const version = await versionAt(reg, key);
      if (version) return { state: "present", version };
    }
    return { state: "missing", version: null };
  } catch {
    // reg.exe blocked or missing: the window attempt itself decides.
    return { state: "unknown", version: null };
  }
}
