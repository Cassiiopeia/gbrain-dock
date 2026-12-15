// The product's .ico (window icon, exe icon): the brand PNG images wrapped in an icon directory.
// Windows Vista and later read PNG-compressed images in .ico files, so no bitmap conversion is needed.

import { brandPng } from "../../core/brand-icon.ts";

/** A complete .ico file with one PNG image per size. */
export function icoBytes(sizes: number[] = [16, 24, 32, 48, 64, 128, 256]): Uint8Array {
  const images = sizes.map(brandPng);
  const header = 6 + 16 * sizes.length;
  const total = header + images.reduce((sum, image) => sum + image.length, 0);
  const ico = new Uint8Array(total);
  const view = new DataView(ico.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, sizes.length, true);
  let offset = header;
  sizes.forEach((size, index) => {
    const entry = 6 + index * 16;
    ico[entry] = size >= 256 ? 0 : size;
    ico[entry + 1] = size >= 256 ? 0 : size;
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, images[index].length, true);
    view.setUint32(entry + 12, offset, true);
    ico.set(images[index], offset);
    offset += images[index].length;
  });
  return ico;
}
