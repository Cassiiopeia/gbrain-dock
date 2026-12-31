// The "Brain backup" section of Settings over the engine API (/backup/*).

import { brainRepairCard } from "./brain-repair-card.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { BackupViewMethods } from "./types-backup.ts";

export function backupMethods(calls: EngineCalls): BackupViewMethods {
  return {
    getBrainRepair: async (isAsking) => brainRepairCard(await calls.call("GET", "/brain-repair"), isAsking),
    pressBrainRepair: (action) => calls.call("POST", `/brain-repair/${action}`, {}),
    getBackups: () => calls.call("GET", "/backup"),
    createBackup: () => calls.call("POST", "/backup/create", {}),
    restoreBackup: (request) => calls.call("POST", "/backup/restore", request),
    retryAttachments: () => calls.call("POST", "/backup/attachments", {}),
    finishRestore: () => calls.call("POST", "/backup/finish", {}),
  };
}
