// The console window of this process on Windows. When gbrain-dock.exe is started from Explorer it gets a console of its
import { spawnShownWindowSync } from "./hidden-process.ts";
// own (the only process attached to it); from a terminal it shares the terminal's console with the shell.

interface ConsoleApi {
  processCount(): number;
  hide(): void;
}

let api: ConsoleApi | null | undefined;

async function loadApi(): Promise<ConsoleApi | null> {
  if (api !== undefined) return api;
  api = null;
  if (process.platform !== "win32") return api;
  try {
    const { dlopen, FFIType, ptr } = await import("bun:ffi");
    const kernel32 = dlopen("kernel32.dll", {
      GetConsoleProcessList: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.u32 },
      GetConsoleWindow: { args: [], returns: FFIType.ptr },
    });
    const user32 = dlopen("user32.dll", { ShowWindow: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 } });
    api = {
      processCount() {
        const ids = new Uint32Array(8);
        return kernel32.symbols.GetConsoleProcessList(ptr(ids), ids.length);
      },
      hide() {
        const window = kernel32.symbols.GetConsoleWindow();
        if (window) user32.symbols.ShowWindow(window, 0);
      },
    };
  } catch {
    // No FFI in this runtime: behave as if started from a terminal.
    api = null;
  }
  return api;
}

/** True when this process is the only one on its console, i.e. it was started by Explorer (double-click). */
export async function ownsConsole(): Promise<boolean> {
  const loaded = await loadApi();
  return loaded ? loaded.processCount() === 1 : false;
}

/** Hides this process's console window (used only when the console is our own). */
export async function hideConsole(): Promise<void> {
  (await loadApi())?.hide();
}

/** A blocking Windows message box (through PowerShell, so no native UI code is needed here). */
export function showMessageBox(title: string, text: string): void {
  if (process.platform !== "win32") return;
  const script = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:GBRAIN_DOCK_MESSAGE_TEXT, $env:GBRAIN_DOCK_MESSAGE_TITLE)";
  // No windowsHide: its SW_HIDE start flag would also hide the message box, which then waits forever unseen.
  // A locked desktop or a disconnected remote session shows the box to nobody: the launcher must still end after a while.
  spawnShownWindowSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script], {
    env: { ...process.env, GBRAIN_DOCK_MESSAGE_TEXT: text, GBRAIN_DOCK_MESSAGE_TITLE: title },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: 120_000,
  });
}
