// Puts an image file on the clipboard so it can be pasted into the issue page. Windows only (PowerShell with the .NET
import { spawnHidden } from "../core/hidden-process.ts";
// clipboard); other systems have no counterpart yet and answer false, the screen then shows the folder instead.

const SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms,System.Drawing",
  "$image = [System.Drawing.Image]::FromFile($env:FEEDBACK_IMAGE)",
  "try { [System.Windows.Forms.Clipboard]::SetImage($image) } finally { $image.Dispose() }",
].join("; ");
const TIMEOUT_MS = 15_000;

/** True when the image is on the clipboard. */
export async function copyImageToClipboard(path: string): Promise<boolean> {
  if (process.platform !== "win32") return false;
  try {
    const child = spawnHidden(["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-Command", SCRIPT], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      env: { ...process.env, FEEDBACK_IMAGE: path },
    });
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    const code = await child.exited;
    clearTimeout(timer);
    return code === 0;
  } catch {
    // PowerShell is missing or cannot start: the image stays in its folder.
    return false;
  }
}
