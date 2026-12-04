// Native calls of the management window, Windows only: the webview library (webview/webview over WebView2, shipped
// in the webview-bun npm package and embedded in gbrain-dock.exe) plus the few user32/kernel32 functions around it.
// Loaded only by `gbrain-dock ui-window` and the opener, never by tests on other platforms.

import { dlopen, FFIType, JSCallback, ptr, type Pointer } from "bun:ffi";

/** UTF-8 C string for the webview API. */
const utf8 = (text: string) => ptr(new TextEncoder().encode(`${text}\0`));
/** UTF-16 C string for the W functions of the Windows API. */
const wide = (text: string) => ptr(Buffer.from(`${text}\0`, "utf16le"));

export const SW_SHOW = 5;
export const SW_RESTORE = 9;
const WAIT_OBJECT_0 = 0;
const WAIT_ABANDONED = 0x80;
const WM_SETICON = 0x80;
const IMAGE_ICON = 1;
const LR_LOADFROMFILE = 0x10;
const MONITOR_DEFAULTTONULL = 0;
/** sizeof(WINDOWPLACEMENT): length, flags, showCmd, ptMinPosition, ptMaxPosition, rcNormalPosition (11 x 4 bytes). */
const PLACEMENT_BYTES = 44;
export const SW_SHOWMAXIMIZED = 3;

export interface Placement {
  left: number;
  top: number;
  right: number;
  bottom: number;
  maximized: boolean;
}

function loadUser32() {
  return dlopen("user32.dll", {
    ShowWindow: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
    SetForegroundWindow: { args: [FFIType.ptr], returns: FFIType.i32 },
    BringWindowToTop: { args: [FFIType.ptr], returns: FFIType.i32 },
    IsWindow: { args: [FFIType.ptr], returns: FFIType.i32 },
    IsIconic: { args: [FFIType.ptr], returns: FFIType.i32 },
    GetWindowPlacement: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    SetWindowPlacement: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    LoadImageW: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.i32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
    SendMessageW: { args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr], returns: FFIType.i64 },
    MonitorFromRect: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.ptr },
    AllowSetForegroundWindow: { args: [FFIType.u32], returns: FFIType.i32 },
  });
}

let user32: ReturnType<typeof loadUser32> | null = null;
const user = () => (user32 ??= loadUser32());

/** Brings an existing top-level window to the front, restoring it when minimized. */
export function focusWindow(hwnd: number): boolean {
  const u = user().symbols;
  const handle = hwnd as unknown as Pointer;
  if (!u.IsWindow(handle)) return false;
  if (u.IsIconic(handle)) u.ShowWindow(handle, SW_RESTORE);
  else u.ShowWindow(handle, SW_SHOW);
  u.BringWindowToTop(handle);
  u.SetForegroundWindow(handle);
  return true;
}

/** Lets the window process this process starts take the foreground (the launcher holds it after a double-click). */
export function allowForegroundForChildren(): void {
  user().symbols.AllowSetForegroundWindow(0xffffffff);
}

export function readPlacement(hwnd: number): Placement | null {
  const buffer = new Int32Array(PLACEMENT_BYTES / 4);
  buffer[0] = PLACEMENT_BYTES;
  if (!user().symbols.GetWindowPlacement(hwnd as unknown as Pointer, ptr(buffer))) return null;
  return { left: buffer[7], top: buffer[8], right: buffer[9], bottom: buffer[10], maximized: buffer[2] === SW_SHOWMAXIMIZED };
}

/** Restores a saved placement when its rectangle is still on a monitor; false leaves the default size. */
export function applyPlacement(hwnd: number, placement: Placement): boolean {
  const rect = new Int32Array([placement.left, placement.top, placement.right, placement.bottom]);
  if (!user().symbols.MonitorFromRect(ptr(rect), MONITOR_DEFAULTTONULL)) return false;
  const buffer = new Int32Array(PLACEMENT_BYTES / 4);
  buffer[0] = PLACEMENT_BYTES;
  buffer[2] = placement.maximized ? SW_SHOWMAXIMIZED : SW_SHOW;
  buffer.set(rect, 7);
  return user().symbols.SetWindowPlacement(hwnd as unknown as Pointer, ptr(buffer)) !== 0;
}

/** Sets the title-bar and taskbar icon from an .ico file. */
export function setWindowIcon(hwnd: number, icoPath: string): boolean {
  const u = user().symbols;
  let isSet = false;
  for (const [kind, size] of [[0, 16], [1, 32]] as const) {
    const icon = u.LoadImageW(null, wide(icoPath), IMAGE_ICON, size, size, LR_LOADFROMFILE);
    if (!icon) continue;
    u.SendMessageW(hwnd as unknown as Pointer, WM_SETICON, BigInt(kind), icon);
    isSet = true;
  }
  return isSet;
}

export function showWindow(hwnd: number, command: number): void {
  user().symbols.ShowWindow(hwnd as unknown as Pointer, command);
  if (command !== 0) user().symbols.SetForegroundWindow(hwnd as unknown as Pointer);
}

/**
 * Takes the named mutex that keeps one management window per gbrain-dock state folder.
 * True when this process now holds it (it is released when the process exits).
 */
export function acquireSingleInstance(name: string): boolean {
  const kernel32 = dlopen("kernel32.dll", {
    CreateMutexW: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr], returns: FFIType.ptr },
    WaitForSingleObject: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.u32 },
  });
  const mutex = kernel32.symbols.CreateMutexW(null, 0, wide(name));
  if (!mutex) return false;
  const wait = kernel32.symbols.WaitForSingleObject(mutex, 0);
  return wait === WAIT_OBJECT_0 || wait === WAIT_ABANDONED;
}

/** Sets a variable in this process's real environment block (WebView2 reads WEBVIEW2_USER_DATA_FOLDER there). */
export function setProcessEnv(name: string, value: string): void {
  const kernel32 = dlopen("kernel32.dll", { SetEnvironmentVariableW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 } });
  kernel32.symbols.SetEnvironmentVariableW(wide(name), wide(value));
  process.env[name] = value;
}

export interface Webview {
  hwnd: number;
  setTitle(title: string): void;
  setSize(width: number, height: number, hint: 0 | 1 | 2 | 3): void;
  navigate(url: string): void;
  init(script: string): void;
  /** Exposes window.<name>() to the page; the handler runs on this thread while run() is blocked in the message loop. */
  bind(name: string, handler: () => void): void;
  /** Runs the message loop until the window is closed. */
  run(): void;
  destroy(): void;
}

/** Opens the webview library and creates a window; null when WebView2 could not start (runtime missing or broken). */
export function createWebview(libraryPath: string): Webview | null {
  const lib = dlopen(libraryPath, {
    webview_create: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.ptr },
    webview_destroy: { args: [FFIType.ptr], returns: FFIType.void },
    webview_run: { args: [FFIType.ptr], returns: FFIType.void },
    webview_get_window: { args: [FFIType.ptr], returns: FFIType.ptr },
    webview_set_title: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void },
    webview_set_size: { args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.void },
    webview_navigate: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void },
    webview_init: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void },
    webview_bind: { args: [FFIType.ptr, FFIType.ptr, FFIType.function, FFIType.ptr], returns: FFIType.void },
    webview_return: { args: [FFIType.ptr, FFIType.ptr, FFIType.i32, FFIType.ptr], returns: FFIType.void },
  });
  const w = lib.symbols.webview_create(0, null);
  if (!w) {
    lib.close();
    return null;
  }
  const callbacks: JSCallback[] = [];
  const hwnd = Number(lib.symbols.webview_get_window(w));
  return {
    hwnd,
    setTitle: (title) => lib.symbols.webview_set_title(w, utf8(title)),
    setSize: (width, height, hint) => lib.symbols.webview_set_size(w, width, height, hint),
    navigate: (url) => lib.symbols.webview_navigate(w, utf8(url)),
    init: (script) => lib.symbols.webview_init(w, utf8(script)),
    bind(name, handler) {
      const callback = new JSCallback(
        (id: Pointer) => {
          try {
            handler();
          } finally {
            lib.symbols.webview_return(w, id, 0, utf8("null"));
          }
        },
        { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.void },
      );
      callbacks.push(callback);
      lib.symbols.webview_bind(w, utf8(name), callback.ptr, null);
    },
    run: () => lib.symbols.webview_run(w),
    destroy() {
      lib.symbols.webview_destroy(w);
      for (const callback of callbacks) callback.close();
      lib.close();
    },
  };
}
