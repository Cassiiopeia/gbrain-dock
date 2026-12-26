// Dashboard alert for a database address from outside the brain's settings.

import type { AddressNotice } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import type { StatusAlert } from "./types.ts";

/** A hold to answer, or memory in use: the dashboard says it, where a first-time screen would hide it. */
export const needsDashboard = (notice: AddressNotice | null | undefined) => !!notice && (notice.kind.startsWith("held") || notice.kind === "kept");

export function databaseAddressAlert(notice: AddressNotice | null | undefined): StatusAlert | null {
  // Unreadable settings are said where the server says why it did not start
  if (!notice || notice.kind === "heldSettings") return null;
  const vars = { variable: notice.variable, place: notice.place || m("database-address.unreadable"), pages: notice.pages ?? 0, folderPages: notice.folderPages ?? "?" };
  const title = m(`database-address.${notice.kind}Title`, vars);
  if (!notice.kind.startsWith("held")) return { title, detail: m(`database-address.${notice.kind}`, vars), isNotice: true };
  const detail = [m(`database-address.${notice.kind}`, vars), notice.kind === "heldUnreached" ? null : m("database-address.goThere", vars), m("database-address.nothingChanged")];
  return { title, detail: detail.filter(Boolean).join(" "), action: { id: "use-folder-brain", label: m(notice.hasFolderBrain ? "database-address.useFolder" : "database-address.newInFolder") } };
}
