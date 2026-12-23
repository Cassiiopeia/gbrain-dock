// The "Brain backup" section of Settings over the engine API (/backup/*).

import type { EngineCalls } from "./engine-calls.ts";
import type { BackupViewMethods } from "./types-backup.ts";

export function backupMethods(calls: EngineCalls): BackupViewMethods {
  return {
    getBackups: () => calls.call("GET", "/backup"),
    createBackup: () => calls.call("POST", "/backup/create", {}),
    restoreBackup: (request) => calls.call("POST", "/backup/restore", request),
  };
}
