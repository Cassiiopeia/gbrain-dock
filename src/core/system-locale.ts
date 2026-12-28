// The language of the operating system. Bun's Intl locale does not follow it (always en-US), so the OS is asked directly.

import { dlopen, FFIType, ptr } from "bun:ffi";
import { spawnHiddenSync } from "./hidden-process.ts";

/** Each answer is kept this long: texts are looked up often, and a changed OS language still arrives without a restart. */
const CACHE_MILLISECONDS = 30_000;
const QUERY_TIMEOUT_MILLISECONDS = 5000;
/** GetUserPreferredUILanguages: answer with names ("ko-KR") instead of numbers. */
const MUI_LANGUAGE_NAME = 0x8;
const LANGUAGE_LIST_CHARACTERS = 1024;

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

/** The display language Windows shows the person, or "" when it does not say. PowerShell's Get-UICulture leaves out every
 *  language the console's code page cannot draw, so on a Windows installed in English it answers en-US for Korean, Japanese and Chinese. */
function readWindowsDisplayLanguage(): string {
  try {
    const { symbols, close } = dlopen("kernel32.dll", { GetUserPreferredUILanguages: { args: [FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 } });
    const languageCount = new Uint32Array(1);
    const names = new Uint16Array(LANGUAGE_LIST_CHARACTERS);
    const length = new Uint32Array([names.length]);
    const isAnswered = symbols.GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, ptr(languageCount), ptr(names), ptr(length)) !== 0;
    close();
    // The names follow each other, each ended by a zero; the first is the display language
    return isAnswered ? String.fromCharCode(...names.subarray(0, names.indexOf(0))) : "";
  } catch {
    // The library or the call is not there: PowerShell is asked instead.
    return "";
  }
}

let cached: { at: number; locale: string } | null = null;

export function systemLocale(): string {
  if (!cached || Date.now() - cached.at >= CACHE_MILLISECONDS) {
    cached = { at: Date.now(), locale: (process.platform === "win32" && readWindowsDisplayLanguage()) || readSystemLocale(process.platform, process.env) || Intl.DateTimeFormat().resolvedOptions().locale };
  }
  return cached.locale;
}
