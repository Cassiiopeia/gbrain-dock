// Opens an address in the user's default browser. GBRAIN_DOCK_OPEN_URL_LOG=<file> appends the address to that file instead (the
// switch test runs and UI checks use, same as the management window's); GBRAIN_DOCK_HEADLESS=1 opens nothing.

import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import type { Ctx } from "./context.ts";
import { isHeadless } from "./headless.ts";
import { revealFileInExplorer, type FileRevealer } from "./open-folder.ts";

export type UrlOpener = (url: string) => Promise<boolean>;

/** True when a browser was told to open it (or the test log got it). */
export async function openUrlInBrowser(ctx: Pick<Ctx, "env">, url: string): Promise<boolean> {
  const testLog = ctx.env.GBRAIN_DOCK_OPEN_URL_LOG;
  if (testLog) {
    appendFileSync(testLog, `${url}\n`, "utf8");
    return true;
  }
  if (isHeadless(ctx)) return false;
  const [command, args] =
    process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  // A launcher that cannot start is reported as "not opened"; the screen then shows the address to copy.
  const started = await new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("spawn", () => resolve(true));
  });
  child.unref();
  return started;
}

/** Shows a file selected in Explorer; the test log gets "select <path>" instead, and a headless run shows nothing. */
export function revealFile(ctx: Pick<Ctx, "env">, file: string, reveal: FileRevealer = revealFileInExplorer): void {
  const testLog = ctx.env.GBRAIN_DOCK_OPEN_URL_LOG;
  if (testLog) {
    appendFileSync(testLog, `select ${file}\n`, "utf8");
    return;
  }
  if (!isHeadless(ctx)) reveal(file);
}
