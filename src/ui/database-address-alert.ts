// Dashboard alert for a database address from outside the brain's settings.

import type { AddressNotice } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import type { StatusAlert } from "./types.ts";

export function databaseAddressAlert(notice: AddressNotice | null | undefined): StatusAlert | null {
  if (!notice) return null;
  const vars = { variable: notice.variable, place: notice.place };
  return { title: m(`database-address.${notice.kind}Title`, vars), detail: m(`database-address.${notice.kind}`, vars) };
}
