// Dashboard alert for a database address from outside the brain's settings.

import type { AddressNotice } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import type { StatusAlert } from "./types.ts";

export function databaseAddressAlert(notice: AddressNotice | null | undefined): StatusAlert | null {
  if (!notice) return null;
  const vars = { variable: notice.variable, place: notice.place || m("database-address.unreadable"), pages: notice.pages ?? 0, folderPages: notice.folderPages ?? "?" };
  const title = m(`database-address.${notice.kind}Title`, vars);
  if (!notice.kind.startsWith("held")) return { title, detail: m(`database-address.${notice.kind}`, vars), isNotice: true };
  const detail = [m(`database-address.${notice.kind}`, vars), notice.kind === "heldUnreached" ? null : m("database-address.goThere", vars), m("database-address.nothingChanged")];
  return { title, detail: detail.filter(Boolean).join(" "), action: { id: "use-folder-brain", label: m(notice.hasFolderBrain ? "database-address.useFolder" : "database-address.newInFolder") } };
}
