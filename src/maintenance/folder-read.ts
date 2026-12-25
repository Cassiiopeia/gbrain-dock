// A documents folder that is there but cannot be read: what was not readable, and the reason in words.

import { m } from "../core/i18n.ts";

/** What a scan could not read. */
export interface UnreadablePart {
  /** Error code of the first failure (EACCES, EBUSY ...). */
  code: string;
  /** Path of the first failure below the scanned folder; "" when the folder itself could not be read. */
  path: string;
  /** Folders and files that could not be read. */
  count: number;
}

/** True for an error that means "not there", which is a different case from "there but not readable". */
export function isGone(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR"].includes(errorCode(error));
}

export function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | null)?.code ?? "unknown";
}

function reasonText(code: string): string {
  if (code === "EACCES" || code === "EPERM") return m("folder-read.permission");
  if (code === "EBUSY") return m("folder-read.busy");
  return m("folder-read.other", { code });
}

export function unreadableText({ code, path, count }: UnreadablePart): string {
  const reason = reasonText(code);
  return path ? m("folder-read.some", { count, path, reason }) : m("folder-read.all", { reason });
}
