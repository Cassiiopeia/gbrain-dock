// The management window's icon, drawn in code so no image file has to be shipped: a blue rounded square (the web
// UI's accent colour) with a white ring and dot. icoBytes() returns a .ico with 16, 32 and 48 pixel images.

type Rgba = [number, number, number, number];

const ACCENT: Rgba = [37, 99, 235, 255];
const WHITE: Rgba = [255, 255, 255, 255];
const SAMPLES = 4;

/** Colour of one point of the icon in unit coordinates (0..1), or null outside the shape. */
function shade(x: number, y: number): Rgba | null {
  const radius = 0.22;
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - radius), 0);
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - radius), 0);
  if (dx * dx + dy * dy > radius * radius) return null;
  const distance = Math.hypot(x - 0.5, y - 0.5);
  if (distance < 0.11 || (distance > 0.2 && distance < 0.29)) return WHITE;
  return ACCENT;
}

/** BGRA rows, bottom-up as an icon bitmap stores them, with 4x4 supersampling for smooth edges. */
export function iconPixels(size: number): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const colour = shade((column + (sx + 0.5) / SAMPLES) / size, (row + (sy + 0.5) / SAMPLES) / size);
          if (!colour) continue;
          r += colour[0];
          g += colour[1];
          b += colour[2];
          a += colour[3];
        }
      }
      const covered = a / 255;
      const offset = ((size - 1 - row) * size + column) * 4;
      pixels[offset] = covered ? Math.round(b / covered) : 0;
      pixels[offset + 1] = covered ? Math.round(g / covered) : 0;
      pixels[offset + 2] = covered ? Math.round(r / covered) : 0;
      pixels[offset + 3] = Math.round(a / (SAMPLES * SAMPLES));
    }
  }
  return pixels;
}

/** One icon image: BITMAPINFOHEADER (height doubled for the mask), BGRA pixels, then an all-zero AND mask. */
function iconImage(size: number): Uint8Array {
  const maskRow = Math.ceil(size / 32) * 4;
  const image = new Uint8Array(40 + size * size * 4 + maskRow * size);
  const view = new DataView(image.buffer);
  view.setUint32(0, 40, true);
  view.setInt32(4, size, true);
  view.setInt32(8, size * 2, true);
  view.setUint16(12, 1, true);
  view.setUint16(14, 32, true);
  view.setUint32(20, size * size * 4 + maskRow * size, true);
  image.set(iconPixels(size), 40);
  return image;
}

/** A complete .ico file. */
export function icoBytes(sizes: number[] = [16, 32, 48]): Uint8Array {
  const images = sizes.map(iconImage);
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
