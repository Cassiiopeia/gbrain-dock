// A backup or restore Dock will not do, with a reason the screen can say in its own language.

import { DockError } from "../core/contract.ts";

export type BackupRefusalReason = "noTools" | "space" | "olderGbrain" | "notOnPostgres" | "notEmpty" | "needsDatabase" | "counts" | "incomplete" | "noContent" | "linkedBrainMissing" | "linkedBrainNotWritable" | "updateRecoveryWaiting" | "databaseAddress" | "settingsUnreadable" | "storageUnreachable";

export class BackupRefusal extends DockError {
  readonly reason: BackupRefusalReason;
  readonly values: Record<string, string | number>;

  constructor(reason: BackupRefusalReason, message: string, values: Record<string, string | number> = {}) {
    super("bad_request", message);
    this.reason = reason;
    this.values = values;
  }
}
