// Attached files are rows in the database plus objects in gbrain's storage. export/import carries neither, so each
// one is uploaded again. Anything that cannot be rebuilt exactly stops the move before it changes something.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { DockError } from "../core/contract.ts";
import { isInsideFolder } from "./move-back-sources.ts";

export interface AttachmentRow {
  storage_path: string;
  filename: string;
  page_slug: string | null;
  source_id: string;
}

export interface Attachment extends AttachmentRow {
  /** Where the bytes are while the old brain is still in place */
  objectPath: string;
}

interface StorageSettings {
  backend?: string;
  localPath?: string;
}

const refusal = (reason: string) => new DockError("bad_request", `attached files cannot be carried to the built-in database: ${reason}; nothing was changed`);

export function planAttachments(rows: AttachmentRow[], storage: StorageSettings | undefined): Attachment[] {
  if (!rows.length) return [];
  const root = storage?.localPath;
  if (storage?.backend !== "local" || !root || !isAbsolute(root)) throw refusal(`${rows.length} file(s) are in "${storage?.backend ?? "no"}" storage, only a local folder is supported`);
  return rows.map((row) => {
    const objectPath = join(root, row.storage_path);
    if (!existsSync(objectPath)) throw refusal(`${row.storage_path} is missing from storage`);
    // The path gbrain will give the file again on upload
    const rebuilt = row.page_slug ? `${row.page_slug}/${row.filename}` : `unsorted/${createHash("sha256").update(readFileSync(objectPath)).digest("hex").slice(0, 8)}-${row.filename}`;
    if (rebuilt !== row.storage_path) throw refusal(`${row.storage_path} would get another path`);
    return { ...row, objectPath };
  });
}

/** Uploads each file into the new brain; a storage folder inside the old brain folder is read from where it was renamed to. */
export async function uploadAttachments(
  attachments: Attachment[],
  folders: { brainDir: string; asideDir: string; stageDir: string },
  upload: (sourceId: string, params: { path: string; page_slug?: string }) => Promise<unknown>,
): Promise<void> {
  for (const [index, attachment] of attachments.entries()) {
    const { objectPath } = attachment;
    const current = isInsideFolder(folders.brainDir, objectPath) ? join(folders.asideDir, relative(folders.brainDir, objectPath)) : objectPath;
    // A copy under its own file name: gbrain names the stored object after the file it is given
    const stageFolder = join(folders.stageDir, String(index));
    mkdirSync(stageFolder, { recursive: true });
    const staged = join(stageFolder, attachment.filename);
    copyFileSync(current, staged);
    const result = (await upload(attachment.source_id, { path: staged, ...(attachment.page_slug ? { page_slug: attachment.page_slug } : {}) })) as { storage_path?: string };
    if (result.storage_path !== attachment.storage_path) throw new DockError("internal", `attached file ${attachment.storage_path} was not carried; nothing was changed`);
  }
}
