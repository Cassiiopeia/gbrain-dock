// Types of the documents-without-a-file API (POST /memory/orphans/...): pages that came from a registered folder and whose
// file is gone. They can be deleted a few at a time and restored while gbrain still holds them.

import type { EngineRoute } from "./contract.ts";

/** Most documents one answer lists and one deletion takes. */
export const ORPHAN_BATCH = 50;

export interface OrphanDoc {
  slug: string;
  sourceId: string;
  title: string;
  /** Where the file was. */
  path: string;
}

export interface RemovedDoc extends OrphanDoc {
  /** ISO time of the deletion. */
  at: string;
  /** ISO time until which gbrain can restore it. */
  until: string;
}

export interface OrphanScan {
  /** false: this gbrain cannot be shown to restore what it deletes, so nothing is offered. */
  isSupported: boolean;
  items: OrphanDoc[];
  /** Imported through an administrative share address: gbrain cannot delete these. */
  blocked: OrphanDoc[];
  /** More may be left than this answer lists. */
  isMore: boolean;
  restoreHours: number;
  removed: RemovedDoc[];
}

export interface OrphanRequest {
  items: { slug: string; sourceId: string }[];
}

export interface OrphanFailure {
  slug: string;
  title: string;
  reason: string;
}

export interface OrphanResult {
  done: number;
  failures: OrphanFailure[];
  /** Ended early after several failures in a row. */
  isStopped: boolean;
}

export const ORPHAN_ROUTES: EngineRoute[] = [
  { method: "POST", path: "/api/v1/memory/orphans/scan", cli: "(documents whose file is gone)", data: "OrphanScan" },
  { method: "POST", path: "/api/v1/memory/orphans/delete", cli: "(delete documents whose file is gone)", body: "OrphanRequest", data: "OrphanResult" },
  { method: "POST", path: "/api/v1/memory/orphans/restore", cli: "(restore deleted documents)", body: "OrphanRequest", data: "OrphanResult" },
];
