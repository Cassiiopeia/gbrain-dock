// Windows exe properties of the bun runtime copy that --compile embeds the program into. bun's own --windows-* flags work
// only on a Windows host and the release build runs on Linux, so the bytes are patched here (like the icon, set-exe-icon.ts):
// - subsystem: console (3) > GUI (2), so Windows opens no console for a double-click or a shortcut (Windows Terminal showed one)
// - version info: product, company, description and version replace "Bun", "Oven" and the bun version
import { readFileSync, writeFileSync } from "node:fs";
import type { FreeRegion } from "./set-exe-icon.ts";

const PE_OPTIONAL_HEADER_SUBSYSTEM_OFFSET = 68;
const SUBSYSTEM_WINDOWS_GUI = 2;
const SUBSYSTEM_WINDOWS_CONSOLE = 3;
const RESOURCE_TYPE_VERSION = 16;
const FIXED_FILE_INFO_SIGNATURE = 0xfeef04bd;
const FIXED_FILE_INFO_LENGTH = 52;
/** Language and code page of the string table: US English, Unicode. */
const STRING_TABLE_KEY = "040904b0";
/** VarFileInfo > Translation value: language 0x0409, code page 0x04b0. */
const TRANSLATION_VALUE = Buffer.from([0x09, 0x04, 0xb0, 0x04]);

export interface ExeProperties {
  productName: string;
  companyName: string;
  description: string;
  internalName: string;
  originalFilename: string;
  copyright: string;
  /** Semver of the build, e.g. "0.22.1" or "0.22.1-rc.1" (the numbers before any "-" go into the file version). */
  version: string;
}

interface PeLayout {
  optionalHeader: number;
  resourceVirtualAddress: number;
  resourceRawOffset: number;
  resourceRawSize: number;
}

const align4 = (size: number) => (size + 3) & ~3;
const utf16 = (text: string) => Buffer.from(`${text}\0`, "utf16le");
const padding = (size: number) => Buffer.alloc(align4(size) - size);

function readPeLayout(exe: Buffer): PeLayout {
  const peOffset = exe.readUInt32LE(0x3c);
  if (exe.toString("latin1", peOffset, peOffset + 4) !== "PE\0\0") throw new Error("the runtime exe is not a PE file");
  const sectionCount = exe.readUInt16LE(peOffset + 6);
  const optionalHeader = peOffset + 24;
  const sectionTable = optionalHeader + exe.readUInt16LE(peOffset + 20);
  for (let index = 0; index < sectionCount; index++) {
    const section = sectionTable + index * 40;
    if (exe.toString("latin1", section, section + 8).replace(/\0+$/, "") !== ".rsrc") continue;
    return { optionalHeader, resourceVirtualAddress: exe.readUInt32LE(section + 12), resourceRawSize: exe.readUInt32LE(section + 16), resourceRawOffset: exe.readUInt32LE(section + 20) };
  }
  throw new Error("the runtime exe has no .rsrc section; its layout changed, update scripts/set-exe-properties.ts");
}

/** The entries of one resource directory (id entries only; named ones sort first and are skipped). */
function resourceDirectoryEntries(exe: Buffer, layout: PeLayout, directoryOffset: number): { id: number; isDirectory: boolean; offset: number }[] {
  const base = layout.resourceRawOffset + directoryOffset;
  const namedCount = exe.readUInt16LE(base + 12);
  const idCount = exe.readUInt16LE(base + 14);
  const entries = [];
  for (let index = namedCount; index < namedCount + idCount; index++) {
    const entry = base + 16 + index * 8;
    const target = exe.readUInt32LE(entry + 4);
    entries.push({ id: exe.readUInt32LE(entry), isDirectory: (target & 0x80000000) !== 0, offset: target & 0x7fffffff });
  }
  return entries;
}

/** File offset of the IMAGE_RESOURCE_DATA_ENTRY of the VERSIONINFO resource (type 16 > first name > first language). */
function findVersionDataEntry(exe: Buffer, layout: PeLayout): number {
  const typeEntry = resourceDirectoryEntries(exe, layout, 0).find((entry) => entry.id === RESOURCE_TYPE_VERSION && entry.isDirectory);
  const nameEntry = typeEntry && resourceDirectoryEntries(exe, layout, typeEntry.offset).find((entry) => entry.isDirectory);
  const languageEntry = nameEntry && resourceDirectoryEntries(exe, layout, nameEntry.offset).find((entry) => !entry.isDirectory);
  if (!languageEntry) throw new Error("the runtime exe has no version resource; its layout changed, update scripts/set-exe-properties.ts");
  return layout.resourceRawOffset + languageEntry.offset;
}

/**
 * One VERSIONINFO node: header (length, value length, type), key, value, children. Each part starts on a 4 byte boundary;
 * the length stops after the last byte of content, without the padding before the next sibling.
 */
function versionNode(key: string, type: 0 | 1, valueLengthField: number, value: Buffer, children: Buffer[] = []): Buffer {
  let node = Buffer.concat([Buffer.alloc(6), utf16(key)]);
  if (value.length) node = Buffer.concat([node, padding(node.length), value]);
  for (const child of children) node = Buffer.concat([node, padding(node.length), child]);
  node.writeUInt16LE(node.length, 0);
  node.writeUInt16LE(valueLengthField, 2);
  node.writeUInt16LE(type, 4);
  return node;
}

/** The whole VS_VERSION_INFO blob: fixed numbers plus the string table (strings keep their order). */
export function buildVersionInfo(fixedFileInfo: Buffer, strings: [name: string, value: string][]): Buffer {
  const entries = strings.map(([name, value]) => versionNode(name, 1, value.length + 1, utf16(value)));
  const stringTable = versionNode(STRING_TABLE_KEY, 1, 0, Buffer.alloc(0), entries);
  const stringFileInfo = versionNode("StringFileInfo", 1, 0, Buffer.alloc(0), [stringTable]);
  const translation = versionNode("Translation", 0, TRANSLATION_VALUE.length, TRANSLATION_VALUE);
  const varFileInfo = versionNode("VarFileInfo", 1, 0, Buffer.alloc(0), [translation]);
  return versionNode("VS_VERSION_INFO", 0, fixedFileInfo.length, fixedFileInfo, [stringFileInfo, varFileInfo]);
}

/** "0.22.1-rc.1" > file version words (major.minor, patch.0). */
function versionWords(version: string): { high: number; low: number; text: string } {
  const numbers = version.split("-")[0].split(".").map(Number);
  if (numbers.length !== 3 || numbers.some((part) => !Number.isInteger(part) || part < 0 || part > 0xffff)) throw new Error(`not a version a Windows exe can carry: ${version}`);
  return { high: (numbers[0] << 16) | numbers[1], low: (numbers[2] << 16) >>> 0, text: `${numbers.join(".")}.0` };
}

/** The strings in the order the runtime used, so Explorer shows the same rows. */
function versionStrings(properties: ExeProperties, fileVersionText: string): [string, string][] {
  return [
    ["FileDescription", properties.description],
    ["FileVersion", fileVersionText],
    ["InternalName", properties.internalName],
    ["OriginalFilename", properties.originalFilename],
    ["ProductName", properties.productName],
    ["ProductVersion", properties.version],
    ["CompanyName", properties.companyName],
    ["LegalCopyright", properties.copyright],
  ];
}

/** Subsystem GUI: the program gets no console from Windows (a terminal user's output is attached again by src/core/console-window.ts). */
export function setExeGuiSubsystem(exe: Buffer): void {
  const { optionalHeader } = readPeLayout(exe);
  const field = optionalHeader + PE_OPTIONAL_HEADER_SUBSYSTEM_OFFSET;
  const current = exe.readUInt16LE(field);
  if (current !== SUBSYSTEM_WINDOWS_CONSOLE && current !== SUBSYSTEM_WINDOWS_GUI) throw new Error(`unexpected PE subsystem ${current} in the runtime exe`);
  exe.writeUInt16LE(SUBSYSTEM_WINDOWS_GUI, field);
}

/** Writes new version info into the free bytes `free` (inside .rsrc) and points the version resource at it. */
export function setExeVersionInfo(exe: Buffer, properties: ExeProperties, free: FreeRegion): void {
  const layout = readPeLayout(exe);
  const dataEntry = findVersionDataEntry(exe, layout);
  const oldOffset = layout.resourceRawOffset + (exe.readUInt32LE(dataEntry) - layout.resourceVirtualAddress);
  const fixedStart = oldOffset + align4(6 + utf16("VS_VERSION_INFO").length);
  if (exe.readUInt32LE(fixedStart) !== FIXED_FILE_INFO_SIGNATURE) throw new Error("the runtime exe's version resource has an unexpected layout; update scripts/set-exe-properties.ts");
  const fixedFileInfo = Buffer.from(exe.subarray(fixedStart, fixedStart + FIXED_FILE_INFO_LENGTH));
  const words = versionWords(properties.version);
  // File version and product version words (major.minor, patch.build)
  for (const field of [8, 16]) fixedFileInfo.writeUInt32LE(words.high >>> 0, field);
  for (const field of [12, 20]) fixedFileInfo.writeUInt32LE(words.low, field);
  const blob = buildVersionInfo(fixedFileInfo, versionStrings(properties, words.text));
  if (free.offset % 4 !== 0 || blob.length > free.length) throw new Error(`the version info (${blob.length} bytes) does not fit the free space in the runtime exe (${free.length} bytes at ${free.offset})`);
  if (free.offset < layout.resourceRawOffset || free.offset + blob.length > layout.resourceRawOffset + layout.resourceRawSize) throw new Error("the free space is outside the resources");
  blob.copy(exe, free.offset);
  exe.writeUInt32LE(layout.resourceVirtualAddress + (free.offset - layout.resourceRawOffset), dataEntry);
  exe.writeUInt32LE(blob.length, dataEntry + 4);
}

/** Subsystem and version info of the runtime copy at `exePath`. */
export function setExeProperties(exePath: string, properties: ExeProperties, free: FreeRegion): void {
  const exe = readFileSync(exePath);
  setExeGuiSubsystem(exe);
  setExeVersionInfo(exe, properties, free);
  writeFileSync(exePath, exe);
}
