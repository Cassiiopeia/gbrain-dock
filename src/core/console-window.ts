// The console of this process on Windows. The shipped exe is a GUI program (no console from Explorer, a shortcut or Windows
// Terminal being the default terminal); a terminal user's output is written to the console of the shell that started it.
// A console-subsystem build (bun run, old exe) is covered too: the only process on its console started it without a terminal.
import { spawnShownWindowSync } from "./hidden-process.ts";

interface ConsoleApi {
  processCount(): number;
  attachParentConsole(): boolean;
  hide(): void;
  writeToTerminal(text: string): boolean;
}

let api: ConsoleApi | null | undefined;

// AttachConsole target: the process that started us
const ATTACH_PARENT_PROCESS = 0xffffffff;
// GetStdHandle(STD_OUTPUT_HANDLE = -11) as a DWORD
const STD_OUTPUT_HANDLE = 0xfffffff5;
// GetFileType of a redirected output: a file or a pipe. A character device is not one: with no console the runtime
// opens NUL as stdout, so a bare command in a shell would print nothing
const FILE_TYPE_DISK = 1;
const FILE_TYPE_PIPE = 3;
// CreateFileW("CONOUT$"): read + write access, shared with the shell, existing console buffer
const GENERIC_READ_WRITE = 0xc0000000;
const FILE_SHARE_READ_WRITE = 3;
const OPEN_EXISTING = 3;

async function loadApi(): Promise<ConsoleApi | null> {
  if (api !== undefined) return api;
  api = null;
  if (process.platform !== "win32") return api;
  try {
    const { dlopen, FFIType, ptr } = await import("bun:ffi");
    const kernel32 = dlopen("kernel32.dll", {
      GetConsoleProcessList: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.u32 },
      GetConsoleWindow: { args: [], returns: FFIType.ptr },
      AttachConsole: { args: [FFIType.u32], returns: FFIType.i32 },
      GetStdHandle: { args: [FFIType.u32], returns: FFIType.i64 },
      GetFileType: { args: [FFIType.i64], returns: FFIType.u32 },
      CreateFileW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i64 },
      WriteConsoleW: { args: [FFIType.i64, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
    });
    const user32 = dlopen("user32.dll", { ShowWindow: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 } });
    const processCount = () => {
      const ids = new Uint32Array(8);
      return kernel32.symbols.GetConsoleProcessList(ptr(ids), ids.length);
    };
    const attachParentConsole = () => kernel32.symbols.AttachConsole(ATTACH_PARENT_PROCESS) !== 0;
    api = {
      processCount,
      attachParentConsole,
      hide() {
        const window = kernel32.symbols.GetConsoleWindow();
        if (window) user32.symbols.ShowWindow(window, 0);
      },
      writeToTerminal(text) {
        // Output redirected to a pipe or file: stdout carries it
        const standardOutput = kernel32.symbols.GetStdHandle(STD_OUTPUT_HANDLE);
        const outputType = standardOutput !== 0n && standardOutput !== -1n ? kernel32.symbols.GetFileType(standardOutput) : 0;
        if (outputType === FILE_TYPE_DISK || outputType === FILE_TYPE_PIPE) return false;
        // No console yet (GUI build): take the one of the shell that started us
        if (processCount() === 0 && !attachParentConsole()) return false;
        // Buffers stay in locals until the calls end, so the garbage collector cannot free what the pointers aim at
        const consoleName = Buffer.from("CONOUT$\0", "utf16le");
        const consoleOutput = kernel32.symbols.CreateFileW(ptr(consoleName), GENERIC_READ_WRITE, FILE_SHARE_READ_WRITE, null, OPEN_EXISTING, 0, null);
        if (consoleOutput === -1n || consoleOutput === 0n) return false;
        try {
          // A console expects CRLF line ends
          const wideText = Buffer.from(text.replace(/\r?\n/g, "\r\n"), "utf16le");
          const writtenCount = new Uint32Array(1);
          return kernel32.symbols.WriteConsoleW(consoleOutput, ptr(wideText), wideText.length / 2, ptr(writtenCount), null) !== 0;
        } finally {
          kernel32.symbols.CloseHandle(consoleOutput);
        }
      },
    };
  } catch {
    // No FFI in this runtime: behave as if started from a terminal.
    api = null;
  }
  return api;
}

/** True when nothing like a terminal started us: Explorer, a shortcut, a service. A terminal's console is attached as a side effect. */
export async function isStartedWithoutTerminal(): Promise<boolean> {
  const loaded = await loadApi();
  if (!loaded) return false;
  const sharingProcessCount = loaded.processCount();
  // Console build: alone on its console = Explorer made one for us; more processes = a shell's console
  if (sharingProcessCount > 0) return sharingProcessCount === 1;
  // GUI build has no console of its own: only a terminal that started us offers one
  return !loaded.attachParentConsole();
}

/** Hides this process's console window (only a console of our own: a console build started without a terminal). */
export async function hideConsole(): Promise<void> {
  (await loadApi())?.hide();
}

/** Writes text to the terminal that started us; false when the output goes elsewhere (pipe, file) or there is no terminal. */
export async function writeToTerminal(text: string): Promise<boolean> {
  const loaded = await loadApi();
  if (!loaded) return false;
  try {
    return loaded.writeToTerminal(text);
  } catch {
    return false;
  }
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
