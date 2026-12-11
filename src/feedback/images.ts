// Screenshots of a feedback: what the screen sends (base64) is checked here by the file's first bytes, never by its
// name, given a plain file name and saved in a local folder. The bytes are never logged.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DockError } from "../core/contract.ts";
import { FEEDBACK_IMAGE_MAX_BYTES, FEEDBACK_IMAGE_MAX_COUNT, type FeedbackImage } from "../core/contract-feedback.ts";
import { m } from "../core/i18n.ts";

export interface DecodedImage {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
}

interface ImageType {
  mime: string;
  ext: string;
  /** True when the first bytes belong to this type. */
  matches: (bytes: Uint8Array) => boolean;
}

const startsWith = (bytes: Uint8Array, prefix: string, at = 0) => [...prefix].every((char, index) => bytes[at + index] === char.charCodeAt(0));

const IMAGE_TYPES: readonly ImageType[] = [
  { mime: "image/png", ext: "png", matches: (b) => b[0] === 0x89 && startsWith(b, "PNG\r\n\x1a\n", 1) },
  { mime: "image/jpeg", ext: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/gif", ext: "gif", matches: (b) => startsWith(b, "GIF87a") || startsWith(b, "GIF89a") },
  { mime: "image/webp", ext: "webp", matches: (b) => startsWith(b, "RIFF") && startsWith(b, "WEBP", 8) },
];

const baseName = (name: string) => name.split(/[\\/]/).pop() ?? "";
const NAME_STEM_MAX = 40;
const BASE64_MAX_LENGTH = Math.ceil((FEEDBACK_IMAGE_MAX_BYTES * 4) / 3) + 4;
const MAX_MB = FEEDBACK_IMAGE_MAX_BYTES / 1024 / 1024;

/** The name without folders, reduced to letters, digits and . _ - , with the extension of the detected type. */
function plainName(name: string, ext: string): string {
  const base = baseName(name);
  const stem = base.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^[._]+|_+$/g, "").slice(0, NAME_STEM_MAX);
  return `${stem || "image"}.${ext}`;
}

/** The images of a request, decoded and checked; the first one that is not acceptable stops with one sentence. */
export function decodeImages(images: readonly FeedbackImage[]): DecodedImage[] {
  if (images.length > FEEDBACK_IMAGE_MAX_COUNT) throw new DockError("bad_request", m("feedback-images.01", { max: FEEDBACK_IMAGE_MAX_COUNT }));
  const used = new Set<string>();
  return images.map((image) => {
    const shown = baseName(image.name);
    if (image.data.length > BASE64_MAX_LENGTH) throw new DockError("bad_request", m("feedback-images.02", { name: shown, mb: MAX_MB }));
    const bytes = new Uint8Array(Buffer.from(image.data, "base64"));
    if (bytes.length > FEEDBACK_IMAGE_MAX_BYTES) throw new DockError("bad_request", m("feedback-images.02", { name: shown, mb: MAX_MB }));
    const type = IMAGE_TYPES.find((candidate) => candidate.matches(bytes));
    if (!type) throw new DockError("bad_request", m("feedback-images.03", { name: shown }));
    let name = plainName(image.name, type.ext);
    // Two screenshots with the same name must not overwrite each other in the folder.
    for (let n = 2; used.has(name.toLowerCase()); n++) name = plainName(`${image.name.replace(/\.[^.]*$/, "")}-${n}`, type.ext);
    used.add(name.toLowerCase());
    return { name, bytes, mime: type.mime };
  });
}

/** The images field of a request body: a list of { name, data } or nothing. */
export function parseImages(value: unknown): FeedbackImage[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new DockError("bad_request", m("feedback-images.04"));
  const images = value.map((item): FeedbackImage => {
    const raw = (item ?? {}) as Record<string, unknown>;
    if (typeof raw.name !== "string" || typeof raw.data !== "string") throw new DockError("bad_request", m("feedback-images.04"));
    return { name: raw.name, data: raw.data };
  });
  decodeImages(images);
  return images;
}

/** Writes the images into `folder` (created); returns the file paths in order. A file that cannot be written is named in `failed`. */
export function saveImages(folder: string, images: readonly DecodedImage[]): { paths: string[]; failed: string[] } {
  const paths: string[] = [];
  const failed: string[] = [];
  if (!images.length) return { paths, failed };
  mkdirSync(folder, { recursive: true });
  for (const image of images) {
    const path = join(folder, image.name);
    try {
      writeFileSync(path, image.bytes);
      paths.push(path);
    } catch {
      // One unwritable screenshot is named in the answer; the report still opens.
      failed.push(image.name);
    }
  }
  return { paths, failed };
}
