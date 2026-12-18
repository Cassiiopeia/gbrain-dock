// Native calls of the management window, Windows only: the webview library (webview/webview over WebView2, shipped
// in the webview-bun npm package and embedded in gbrain-dock.exe) plus the few user32/kernel32 functions around it.
// Loaded only by `gbrain-dock ui-window` and the opener, never by tests on other platforms.

import { dlopen, FFIType, JSCallback, ptr, type Pointer } from "bun:ffi";
import { bringToFront, type FrontOps, type FrontResult } from "./front.ts";
import { centerOf, moveRectIntoView, packPoint, type Rect } from "./placement.ts";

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
const GA_ROOT = 2;
const HWND_TOPMOST = -1n;
const HWND_NOTOPMOST = -2n;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOZORDER = 0x4;
const SWP_NOACTIVATE = 0x10;
const SWP_SHOWWINDOW = 0x40;
/** FlashWindowEx: flash the caption and the taskbar button until the window comes to the foreground (FLASHW_ALL | FLASHW_TIMERNOFG). */
const FLASH_UNTIL_FOREGROUND = 0xf;
/** sizeof(FLASHWINFO) on x64: cbSize, padding, hwnd, dwFlags, uCount, dwTimeout. */
const FLASHINFO_BYTES = 32;
/** sizeof(MONITORINFO): cbSize, rcMonitor, rcWork, dwFlags (10 x 4 bytes). */
const MONITORINFO_BYTES = 40;
/** sizeof(WINDOWPLACEMENT): length, flags, showCmd, ptMinPosition, ptMaxPosition, rcNormalPosition (11 x 4 bytes). */
const PLACEMENT_BYTES = 44;
export const SW_SHOWMAXIMIZED = 3;

export interface Placement extends Rect {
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

/** Window functions behind the front switch and the move into view; loaded apart so a missing export cannot break the rest. */
function loadFrontApi() {
  return {
    user: dlopen("user32.dll", {
      GetForegroundWindow: { args: [], returns: FFIType.ptr },
      GetWindowThreadProcessId: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.u32 },
      AttachThreadInput: { args: [FFIType.u32, FFIType.u32, FFIType.i32], returns: FFIType.i32 },
      SetWindowPos: { args: [FFIType.ptr, FFIType.i64, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.u32], returns: FFIType.i32 },
      FlashWindowEx: { args: [FFIType.ptr], returns: FFIType.i32 },
      GetWindowRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      IsZoomed: { args: [FFIType.ptr], returns: FFIType.i32 },
      WindowFromPoint: { args: [FFIType.i64], returns: FFIType.ptr },
      GetAncestor: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.ptr },
      EnumDisplayMonitors: { args: [FFIType.ptr, FFIType.ptr, FFIType.function, FFIType.ptr], returns: FFIType.i32 },
      GetMonitorInfoW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    }).symbols,
    currentThreadId: dlopen("kernel32.dll", { GetCurrentThreadId: { args: [], returns: FFIType.u32 } }).symbols.GetCurrentThreadId,
  };
}

let frontApi: ReturnType<typeof loadFrontApi> | null = null;
const front = () => (frontApi ??= loadFrontApi());
const frontUser = () => front().user;

const asHandle = (hwnd: number) => hwnd as unknown as Pointer;

/** The window belongs to the process that recorded it (a window handle can be reused by another program after a crash). */
export function isWindowOfProcess(hwnd: number, pid: number): boolean {
  if (!user().symbols.IsWindow(asHandle(hwnd))) return false;
  const owner = new Uint32Array(1);
  frontUser().GetWindowThreadProcessId(asHandle(hwnd), ptr(owner));
  return owner[0] === pid;
}

/** Work areas (monitor minus taskbar) of every connected monitor. */
function listWorkAreas(): Rect[] {
  const areas: Rect[] = [];
  const api = frontUser();
  const callback = new JSCallback(
    (monitor: Pointer) => {
      const info = new Int32Array(MONITORINFO_BYTES / 4);
      info[0] = MONITORINFO_BYTES;
      if (api.GetMonitorInfoW(monitor, ptr(info))) areas.push({ left: info[5], top: info[6], right: info[7], bottom: info[8] });
      return 1;
    },
    { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  );
  try {
    api.EnumDisplayMonitors(null, null, callback.ptr, null);
  } finally {
    callback.close();
  }
  return areas;
}

function windowRect(hwnd: number): Rect | null {
  const rect = new Int32Array(4);
  return frontUser().GetWindowRect(asHandle(hwnd), ptr(rect)) ? { left: rect[0], top: rect[1], right: rect[2], bottom: rect[3] } : null;
}

/** Moves a window that lies outside every monitor (or has its title bar out of reach) into the nearest work area; null when it was fine. */
export function moveWindowIntoView(hwnd: number): { from: Rect; to: Rect } | null {
  const handle = asHandle(hwnd);
  // A minimized window reports a parked rectangle far off screen, and a maximized one is placed by Windows itself.
  if (user().symbols.IsIconic(handle) || frontUser().IsZoomed(handle)) return null;
  const from = windowRect(hwnd);
  if (!from) return null;
  const to = moveRectIntoView(from, listWorkAreas());
  if (!to) return null;
  frontUser().SetWindowPos(handle, 0n, to.left, to.top, to.right - to.left, to.bottom - to.top, SWP_NOZORDER | SWP_NOACTIVATE);
  return { from, to };
}

const describeRect = (rect: Rect) => `${rect.left},${rect.top} ${rect.right - rect.left}x${rect.bottom - rect.top}`;

/** The real Win32 operations of the front switch for one window. */
function frontOps(hwnd: number): FrontOps {
  const u = user().symbols;
  const f = frontUser();
  const handle = asHandle(hwnd);
  const requestForeground = () => {
    u.BringWindowToTop(handle);
    u.SetForegroundWindow(handle);
  };
  return {
    isMinimized: () => u.IsIconic(handle) !== 0,
    showOrRestore: () => void u.ShowWindow(handle, u.IsIconic(handle) ? SW_RESTORE : SW_SHOW),
    moveIntoView() {
      const moved = moveWindowIntoView(hwnd);
      return moved ? `moved into view (${describeRect(moved.from)} -> ${describeRect(moved.to)})` : null;
    },
    isForeground: () => Number(f.GetForegroundWindow()) === hwnd,
    requestForeground,
    requestForegroundWithInputAttached() {
      const foreground = f.GetForegroundWindow();
      if (!foreground || Number(foreground) === hwnd) return;
      // Windows lets a thread switch the foreground when it shares input state with the thread that owns it.
      const foregroundThread = f.GetWindowThreadProcessId(foreground, null);
      const thisThread = front().currentThreadId();
      f.AttachThreadInput(thisThread, foregroundThread, 1);
      try {
        requestForeground();
      } finally {
        f.AttachThreadInput(thisThread, foregroundThread, 0);
      }
    },
    raiseAboveOthers() {
      const flags = SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW;
      const isRaised = f.SetWindowPos(handle, HWND_TOPMOST, 0, 0, 0, 0, flags) !== 0;
      f.SetWindowPos(handle, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
      return isRaised;
    },
    flashTaskbarButton() {
      const bytes = new Uint8Array(FLASHINFO_BYTES);
      const info = new DataView(bytes.buffer);
      info.setUint32(0, FLASHINFO_BYTES, true);
      info.setBigUint64(8, BigInt(hwnd), true);
      info.setUint32(16, FLASH_UNTIL_FOREGROUND, true);
      // The return value is the previous caption state, not a success flag.
      f.FlashWindowEx(ptr(bytes));
    },
    isVisibleAtCenter() {
      const rect = windowRect(hwnd);
      if (!rect) return false;
      const { x, y } = centerOf(rect);
      const top = f.WindowFromPoint(packPoint(x, y));
      return !!top && Number(f.GetAncestor(top, GA_ROOT)) === hwnd;
    },
  };
}

/** Brings an existing top-level window to the front (restore, move into view, foreground request, raise and flash) and says how far it got. */
export function focusWindow(hwnd: number): Promise<FrontResult> {
  return bringToFront(frontOps(hwnd));
}

/**
 * Lets the window process this process starts take the foreground (the launcher holds it after a double-click).
 * False when Windows refused: this process holds no foreground right itself, so it has none to hand on.
 */
export function allowForegroundForChildren(): boolean {
  return user().symbols.AllowSetForegroundWindow(0xffffffff) !== 0;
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
