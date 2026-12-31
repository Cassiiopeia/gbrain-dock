// The "Brain backup" section of Settings.

import type { BackupRefusalReason } from "../backup/refusal.ts";
import type { Backup } from "../backup/store.ts";

import type { StrayDatabaseReport } from "../backup/stray-database.ts";

export interface BackupRun {
  phase: "idle" | "backingUp" | "restoring" | "done" | "failed";
  step: "copy" | "check" | null;
  /** The work is done and the gbrain server is being started again. */
  isWaitingServer?: boolean;
  /** What was done last, for the sentence after it. */
  action: "backup" | "restore" | null;
  error: string | null;
  /** A refusal the screen can say in its own language; null for other errors. */
  refusal: { reason: BackupRefusalReason; values: Record<string, string | number> } | null;
  /** After a restore: the brain folder that was in use, kept. */
  keptFolder: string | null;
  /** After a restore over a damaged config.json: the damaged file under its new name. */
  keptDamagedConfig: string | null;
}

export interface BackupListItem extends Backup {
  /** The installed gbrain is newer: restoring upgrades the brain. */
  isUpgradedOnRestore: boolean;
}

export interface BackupView {
  run: BackupRun;
  backups: BackupListItem[];
  /** Where the backups are on this computer: a broken computer takes them with it, so the screen says to copy them elsewhere */
  folder: string;
  /** Set when an earlier restore turned a linked brain into a plain folder */
  splitBrain?: { databaseFolder: string; pagesFolder: string } | null;
  /** Set when a backup of an earlier version moved a linked brain to an empty database */
  strayDatabase?: StrayDatabaseReport | null;
  /** An interrupted update still waits to be undone: restoring a backup gives it up, and the screen says so first */
  isUpdateRecoveryWaiting?: boolean;
  /** A restore switched the backup in and its last steps have not passed; the server is off meanwhile */
  owedRestore?: { reason: string; setAside: string | null; canUpdate: boolean } | null;
  /** A restore still has attachments to copy back; folder is null when its record cannot be read */
  owedAttachments?: { folder: string | null; reason: string | null } | null;
}

export interface BrainRepairCard {
  title: string;
  lines: string[];
  buttons: { id: "check" | "run" | "cancel" | "later" | "put-back" | "dismiss"; label: string }[];
  isError: boolean;
  isRunning: boolean;
}

export type BrainRepairAction = "check" | "run" | "cancel" | "put-back" | "dismiss";

export interface BackupViewMethods {
  /** `isAsking`: this page pressed Repair and has not answered the counts yet. */
  getBrainRepair(isAsking: boolean): Promise<BrainRepairCard | null>;
  pressBrainRepair(action: BrainRepairAction): Promise<unknown>;
  getBackups(): Promise<BackupView>;
  createBackup(): Promise<{ started: true }>;
  restoreBackup(request: { name: string; database?: string; isGivingUpUpdateRecovery?: boolean }): Promise<{ started: true }>;
  retryAttachments(): Promise<{ started: true }>;
  finishRestore(): Promise<{ started: true }>;
}
