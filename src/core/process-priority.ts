// Background work (gbrain import and embed, the Ollama gbrain-dock starts) runs below the user's own programs:
// lower scheduling priority, and for Ollama at most half of the logical cores.

import { cpus, setPriority, constants } from "node:os";
import { dlopen, FFIType, ptr } from "bun:ffi";

const BELOW_NORMAL_PRIORITY_CLASS = 0x4000;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const PROCESS_SET_INFORMATION = 0x200;
const TH32CS_SNAPPROCESS = 0x2;
/** PROCESSENTRY32W: process id at 8, parent process id at 32; 568 bytes on x64. */
const ENTRY_SIZE = 568;
const ENTRY_PID = 8;
const ENTRY_PARENT = 32;

interface Win32 {
  children(root: number): number[];
  lower(pid: number, halfCores: boolean): void;
}

let win32: Win32 | null | undefined;

function loadWin32(): Win32 | null {
  if (win32 !== undefined) return win32;
  win32 = null;
  if (process.platform !== "win32") return win32;
  try {
    const k = dlopen("kernel32.dll", {
      CreateToolhelp32Snapshot: { args: [FFIType.u32, FFIType.u32], returns: FFIType.u64 },
      Process32FirstW: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      Process32NextW: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.u64 },
      CloseHandle: { args: [FFIType.u64], returns: FFIType.i32 },
      SetPriorityClass: { args: [FFIType.u64, FFIType.u32], returns: FFIType.i32 },
      GetProcessAffinityMask: { args: [FFIType.u64, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      SetProcessAffinityMask: { args: [FFIType.u64, FFIType.u64], returns: FFIType.i32 },
    }).symbols;
    win32 = {
      children(root) {
        const snapshot = k.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (!snapshot || snapshot === 0xffffffffffffffffn) return [];
        const parents = new Map<number, number[]>();
        const buffer = new Uint8Array(ENTRY_SIZE);
        const view = new DataView(buffer.buffer);
        try {
          view.setUint32(0, ENTRY_SIZE, true);
          for (let more = k.Process32FirstW(snapshot, ptr(buffer)); more; more = k.Process32NextW(snapshot, ptr(buffer))) {
            const parent = view.getUint32(ENTRY_PARENT, true);
            const list = parents.get(parent) ?? [];
            list.push(view.getUint32(ENTRY_PID, true));
            parents.set(parent, list);
          }
        } finally {
          k.CloseHandle(snapshot);
        }
        const found: number[] = [];
        const queue = [root];
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          for (const child of parents.get(next) ?? []) {
            if (child === root || found.includes(child)) continue;
            found.push(child);
            queue.push(child);
          }
        }
        return found;
      },
      lower(pid, halfCores) {
        const handle = k.OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if (!handle) return;
        try {
          k.SetPriorityClass(handle, BELOW_NORMAL_PRIORITY_CLASS);
          if (!halfCores) return;
          const masks = new BigUint64Array(2);
          if (!k.GetProcessAffinityMask(handle, ptr(masks), ptr(masks.subarray(1)))) return;
          const kept = halfOfCores(masks[1]);
          if (kept !== 0n && kept !== masks[0]) k.SetProcessAffinityMask(handle, kept);
        } finally {
          k.CloseHandle(handle);
        }
      },
    };
  } catch {
    // No FFI in this runtime: background work keeps the normal priority.
    win32 = null;
  }
  return win32;
}

/** The upper half of the cores in a system affinity mask (the lower ones are where Windows handles its interrupts). */
export function halfOfCores(systemMask: bigint): bigint {
  const bits: bigint[] = [];
  for (let bit = 0n; bit < 64n; bit++) if (systemMask & (1n << bit)) bits.push(1n << bit);
  if (bits.length < 2) return systemMask;
  return bits.slice(Math.floor(bits.length / 2)).reduce((mask, bit) => mask | bit, 0n);
}

/** Lowers one process; its children created afterwards inherit it. Never throws: a process that is gone or protected is left alone. */
export function lowerPriority(pid: number): void {
  try {
    const api = loadWin32();
    if (api) api.lower(pid, false);
    else if (process.platform !== "win32") setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // The process ended or may not be changed: nothing to lower.
  }
}

/**
 * Lowers a process and all its descendants and keeps Ollama to half of the cores. Ollama starts its model
 * runner with a higher priority of its own, so the runner is lowered again whenever it appears.
 */
export function throttleProcessTree(rootPid: number): void {
  try {
    const api = loadWin32();
    if (!api) {
      lowerPriority(rootPid);
      return;
    }
    api.lower(rootPid, false);
    for (const pid of api.children(rootPid)) api.lower(pid, cpus().length > 3);
  } catch {
    // The tree changed while it was walked: the next pass catches up.
  }
}
