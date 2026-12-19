// Replaces the icon of the bun runtime exe (the one --compile embeds the program into) with the brand icon.
// bun's own --windows-icon works only when the build runs on Windows; the release build runs on Linux, and a resource
// editor cannot grow the resources because bun adds its sections behind them. So the one 256 pixel image the runtime
// carries is overwritten in place with the (smaller) PNG icon image, and its directory entry gets the new size.
import { readFileSync, writeFileSync } from "node:fs";
import { brandPng } from "../src/core/brand-icon.ts";

/** BITMAPINFOHEADER of the runtime's 256x256 32-bit icon image (height doubled for the mask). */
const RUNTIME_IMAGE_HEADER = Buffer.from([0x28, 0, 0, 0, 0x00, 0x01, 0, 0, 0x00, 0x02, 0, 0, 0x01, 0, 0x20, 0]);
/** Icon group directory: one 256 pixel 32-bit entry (width and height 0 mean 256), followed by its size and image id. */
const GROUP_PREFIX = Buffer.from([0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0x20, 0]);

function findOnce(buffer: Buffer, pattern: Buffer, what: string): number {
  const first = buffer.indexOf(pattern);
  if (first < 0 || buffer.indexOf(pattern, first + 1) >= 0) throw new Error(`the runtime exe has no single ${what}; its layout changed, update scripts/set-exe-icon.ts`);
  return first;
}

/** Bytes of the icon slot behind the brand PNG: nothing reads them, set-exe-properties.ts puts the version info there. */
export interface FreeRegion {
  offset: number;
  length: number;
}

export function setExeIcon(exePath: string): FreeRegion {
  const exe = readFileSync(exePath);
  const image = findOnce(exe, RUNTIME_IMAGE_HEADER, "256 pixel icon image");
  const group = findOnce(exe, GROUP_PREFIX, "icon group entry");
  const slot = exe.readUInt32LE(group + GROUP_PREFIX.length);
  const png = Buffer.from(brandPng(256));
  if (png.length > slot) throw new Error(`the brand icon (${png.length} bytes) does not fit the runtime's icon slot (${slot} bytes)`);
  exe.fill(0, image, image + slot);
  png.copy(exe, image);
  exe.writeUInt32LE(png.length, group + GROUP_PREFIX.length);
  writeFileSync(exePath, exe);
  const usedBytes = (png.length + 3) & ~3;
  return { offset: image + usedBytes, length: slot - usedBytes };
}
