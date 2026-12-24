// Made-up answers for the database section in the demo UI.

import type { BackupViewMethods } from "../types-backup.ts";
import type { DatabaseViewMethods } from "../types-database.ts";

export function mockDatabaseMethods(): DatabaseViewMethods & BackupViewMethods {
  const started = async () => ({ started: true as const });
  return {
    getBackups: async () => ({ run: { phase: "idle", step: null, action: null, error: null, refusal: null, keptFolder: null }, backups: [] }),
    createBackup: started,
    restoreBackup: started,
    getDatabase: async () => ({ isSupported: true, engine: "pglite", run: { phase: "idle", step: null, error: null, refusal: null, loss: null, canContinue: null, keptFolder: null, stopReason: null, isSearchLimited: false }, statusError: null, isInterrupted: false, canGoBack: false, result: null, owedConnection: null, currentDatabase: null, lastAddress: null }),
    checkDatabase: async (request) => ({ checks: [], plan: null, user: request.address.user, isThisComputer: false }),
    linkDatabasePages: async () => ({ isDone: true }),
    moveDatabase: started,
    inspectDatabaseMove: started,
    continueDatabaseMove: started,
    goBackDatabase: started,
    connectMovedDatabase: async () => ({ isDone: true }),
    createDatabase: async () => ({ database: "gbrain_20260101", isCreated: true, sql: null }),
    getDatabaseKept: async () => ({ databases: [], folders: [] }),
    getDatabaseLeftBehind: async () => ({ leftBehind: [], confirmation: null, hasOutsideFolders: false }),
    moveDatabaseBack: started,
    keepDatabase: async () => ({ isDone: true }),
  };
}
