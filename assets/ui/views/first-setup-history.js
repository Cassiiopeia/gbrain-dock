// First setup, "past chats": the backfill view of the console in its setup variant (choose tool profiles and a date range, runs in the background).

import { mountBackfill } from "./backfill.js";

export function mountHistory(host, signal) {
  return mountBackfill(host, { signal, variant: "setup" });
}
