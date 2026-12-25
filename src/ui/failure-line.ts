// The sentence of a failed request. One that has no translation gets a general line first, so a screen in another
// language never shows English alone; English stays as it is.

import { errorMessage } from "../core/errors.ts";
import { isTranslated, language, m } from "../core/i18n.ts";

/** The kinds of failure the general line names; every other code is "other". */
const FAILURE_KINDS: Record<string, string> = {
  download_unreachable: "download", download_failed: "download", download_interrupted: "download", feed_unreachable: "download", registry_unreachable: "download",
  not_found: "notFound", source_missing: "notFound", gbrain_missing: "notFound", bun_not_found: "notFound",
  already_running: "busy", queue_busy: "busy", brain_in_use: "busy", copy_in_use: "busy", source_in_use: "busy", tool_in_use: "busy", gbrain_files_in_use: "busy",
  not_enough_space: "noSpace", not_enough_disk_space: "noSpace", disk_full: "noSpace",
};

/** The answer for a failed request. `original` is the sentence alone, for a screen that already says its own line. */
export function failureOf(err: unknown): { ok: false; code: string; error: string; original?: string; status: number } {
  const message = errorMessage(err);
  const code = err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string" ? (err as { code: string }).code : "bad_request";
  const status = code === "not_available" ? 501 : code === "engine_unreachable" ? 503 : code === "already_running" ? 409 : code === "not_found" ? 404 : 400;
  // The page words not_available itself
  if (language() === "en" || code === "not_available" || isTranslated(message)) return { ok: false, code, error: message, status };
  return { ok: false, code, error: `${m(`server.failed.${FAILURE_KINDS[code] ?? "other"}`)} (${message})`, original: message, status };
}
