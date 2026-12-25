// gbrain writes a marker into every documents folder when it opens the brain; a folder it may not enter or write stops the whole server.

import { m } from "../core/i18n.ts";

const BLOCKED_MARKER = /E(?:ACCES|PERM): [^\n]*, open '([^\n]+)[\\/]\.gbrain-managed[^\\/\n]*'/;

/** The folder named by a server output line, or null. */
export const blockedDocsFolder = (output: string): string | null => BLOCKED_MARKER.exec(output)?.[1] ?? null;

export const blockedDocsFolderMessage = (folder: string): string => m("blocked-docs-folder", { folder });
