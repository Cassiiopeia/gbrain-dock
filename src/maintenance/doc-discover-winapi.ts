// The Windows calls of the folder discovery, kept in one module so the rest of the scan runs (and is tested) without
// them: the real locations of the user's known folders (SHGetKnownFolderPath: OneDrive redirection, localized names),
// the fixed local drives (GetDriveType, minus subst drives) and the "online only" attribute of OneDrive placeholders.
// Loaded lazily and only on Windows; every function answers null/false/[] when a call fails.

import { dlopen, FFIType, ptr, read, type Pointer } from "bun:ffi";

const wide = (text: string) => ptr(Buffer.from(`${text}\0`, "utf16le"));

const KNOWN_FOLDER_IDS = {
  profile: "5E6C858F-0E22-4760-9AFE-EA3317B67173",
  documents: "FDD39AD0-238F-46AF-ADB4-6C85480369C7",
  desktop: "B4BFCC3A-DB2C-424C-B029-7FE99A87C641",
  downloads: "374DE290-123F-4565-9164-39C4925E467B",
} as const;
export type KnownFolderName = keyof typeof KNOWN_FOLDER_IDS;

const DRIVE_FIXED = 3;
const ATTRIBUTE_OFFLINE = 0x1000;
const ATTRIBUTE_RECALL_ON_OPEN = 0x40000;
const ATTRIBUTE_RECALL_ON_DATA_ACCESS = 0x400000;
const INVALID_ATTRIBUTES = 0xffffffff;

/** GUID in the memory layout of the Windows API (Data1..Data3 little endian, Data4 as written). */
export function guidBytes(text: string): Buffer {
  const hex = text.replace(/[{}-]/g, "");
  const out = Buffer.alloc(16);
  out.writeUInt32LE(parseInt(hex.slice(0, 8), 16), 0);
  out.writeUInt16LE(parseInt(hex.slice(8, 12), 16), 4);
  out.writeUInt16LE(parseInt(hex.slice(12, 16), 16), 6);
  Buffer.from(hex.slice(16), "hex").copy(out, 8);
  return out;
}

function lazy<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

const shell32 = lazy(() => dlopen("shell32.dll", { SHGetKnownFolderPath: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 } }));
const ole32 = lazy(() => dlopen("ole32.dll", { CoTaskMemFree: { args: [FFIType.ptr], returns: FFIType.void } }));
const kernel32 = lazy(() =>
  dlopen("kernel32.dll", {
    GetLogicalDrives: { args: [], returns: FFIType.u32 },
    GetDriveTypeW: { args: [FFIType.ptr], returns: FFIType.u32 },
    QueryDosDeviceW: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.u32 },
    GetFileAttributesW: { args: [FFIType.ptr], returns: FFIType.u32 },
    CreateFileW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i64 },
    DeviceIoControl: { args: [FFIType.i64, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
  }),
);

/** Real path of a known folder of the signed-in user, or null. */
export function knownFolderPath(name: KnownFolderName): string | null {
  try {
    const guid = guidBytes(KNOWN_FOLDER_IDS[name]);
    const out = Buffer.alloc(8);
    const result = shell32().symbols.SHGetKnownFolderPath(ptr(guid), 0, null, ptr(out));
    const address = read.ptr(ptr(out), 0);
    if (result < 0 || !address) return null;
    let text = "";
    for (let index = 0; index < 32768; index++) {
      const unit = read.u16(address, index * 2);
      if (unit === 0) break;
      text += String.fromCharCode(unit);
    }
    ole32().symbols.CoTaskMemFree(address as Pointer);
    return text || null;
  } catch {
    // The call is not available (not Windows, blocked): the caller falls back to the environment variables.
    return null;
  }
}

/** The drive probes of Windows, replaceable in tests. */
export interface DriveProbes {
  /** Bit n set: drive letter A+n exists (GetLogicalDrives). */
  logicalDrives(): number;
  /** GetDriveType of "X:\": 3 is a fixed disk, 2 removable, 4 network, 5 optical, 6 RAM disk. */
  driveType(letter: string): number;
  /** QueryDosDevice of "X:". */
  dosDevice(letter: string): string;
}

/** Roots ("C:/") of the fixed local drives: no removable, network, optical or RAM drives and no subst (virtual) drives. */
export function pickFixedDrives(probes: DriveProbes): string[] {
  const mask = probes.logicalDrives();
  const roots: string[] = [];
  for (let index = 0; index < 26; index++) {
    if (!(mask & (1 << index))) continue;
    const letter = String.fromCharCode(65 + index);
    if (probes.driveType(letter) !== DRIVE_FIXED) continue;
    // A subst drive maps to "\??\<folder>"; a real volume maps to "\Device\HarddiskVolume<n>".
    if (probes.dosDevice(letter).startsWith("\\??\\")) continue;
    roots.push(`${letter}:/`);
  }
  return roots;
}

const realDriveProbes: DriveProbes = {
  logicalDrives: () => kernel32().symbols.GetLogicalDrives(),
  driveType: (letter) => kernel32().symbols.GetDriveTypeW(wide(`${letter}:\\`)),
  dosDevice(letter) {
    const target = Buffer.alloc(1040);
    const length = kernel32().symbols.QueryDosDeviceW(wide(`${letter}:`), ptr(target), 520);
    return length > 0 ? target.toString("utf16le", 0, length * 2).split("\0")[0] : "";
  },
};

export function fixedDriveRoots(): string[] {
  try {
    return pickFixedDrives(realDriveProbes);
  } catch {
    // Without the drive calls only the user's folders are scanned.
    return [];
  }
}

/** The bus of the disk under a drive letter (STORAGE_BUS_TYPE: 7 is USB), or null. Needs no administrator. */
export function driveBusType(letter: string): number | null {
  try {
    // Opened for no access at all: enough to ask about the device
    const handle = kernel32().symbols.CreateFileW(wide(`\\\\.\\${letter}:`), 0, 3, null, 3, 0, null);
    if (BigInt(handle) === -1n) return null;
    try {
      // STORAGE_PROPERTY_QUERY for StorageDeviceProperty; BusType is at byte 28 of the answer
      const query = Buffer.alloc(12);
      const out = Buffer.alloc(1024);
      const returned = Buffer.alloc(4);
      const ok = kernel32().symbols.DeviceIoControl(handle, 0x2d1400, ptr(query), query.length, ptr(out), out.length, ptr(returned), null);
      return ok && returned.readUInt32LE(0) >= 32 ? out.readUInt32LE(28) : null;
    } finally {
      kernel32().symbols.CloseHandle(handle);
    }
  } catch {
    return null;
  }
}

export const isUsbDrive = (letter: string): boolean => driveBusType(letter) === 7;

/** true for a OneDrive placeholder that is not on this PC (reading it would download it). */
export function isCloudOnly(path: string): boolean {
  try {
    const attributes = kernel32().symbols.GetFileAttributesW(wide(path));
    if (attributes === INVALID_ATTRIBUTES) return false;
    return (attributes & (ATTRIBUTE_OFFLINE | ATTRIBUTE_RECALL_ON_OPEN | ATTRIBUTE_RECALL_ON_DATA_ACCESS)) !== 0;
  } catch {
    // Unknown attributes: treat the folder as local.
    return false;
  }
}
