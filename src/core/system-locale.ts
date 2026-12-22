// The language of the operating system. Bun's Intl locale does not follow it (always en-US), so the OS is asked directly.

import { spawnHiddenSync } from "./hidden-process.ts";

/** Each answer is kept this long: texts are looked up often, and a changed OS language still arrives without a restart. */
const CACHE_MILLISECONDS = 30_000;
const QUERY_TIMEOUT_MILLISECONDS = 5000;

export type CommandReader = (command: string[]) => string;

const runCommand: CommandReader = (command) => {
  const result = spawnHiddenSync(command, { stdout: "pipe", stderr: "ignore", timeout: QUERY_TIMEOUT_MILLISECONDS });
  return result.success ? result.stdout!.toString() : "";
};

/** The first preferred UI language ("ko-KR"), or "" when the OS does not say. */
export function readSystemLocale(platform: NodeJS.Platform, env: Record<string, string | undefined>, run: CommandReader = runCommand): string {
  try {
    // `( "ko-KR", ko )`: the first entry is the display language
    if (platform === "darwin") return run(["defaults", "read", "-g", "AppleLanguages"]).match(/[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*/)?.[0] ?? "";
    if (platform === "win32") return run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "(Get-UICulture).Name"]).trim();
  } catch {
    // The command is missing or blocked: the caller falls back to the runtime's locale.
    return "";
  }
  return env.LC_ALL || env.LC_MESSAGES || env.LANG || "";
}

let cached: { at: number; locale: string } | null = null;

export function systemLocale(): string {
  if (!cached || Date.now() - cached.at >= CACHE_MILLISECONDS) {
    cached = { at: Date.now(), locale: readSystemLocale(process.platform, process.env) || Intl.DateTimeFormat().resolvedOptions().locale };
  }
  return cached.locale;
}
