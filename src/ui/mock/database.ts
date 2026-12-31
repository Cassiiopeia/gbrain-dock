// Made-up answers for the database section in the demo UI.

import type { BackupViewMethods } from "../types-backup.ts";
import type { DatabaseViewMethods } from "../types-database.ts";

export function mockDatabaseMethods(): DatabaseViewMethods & BackupViewMethods {
  const started = async () => ({ started: true as const });
  return {
    getBrainRepair: async () => null,
    pressBrainRepair: async () => null,
    getBackups: async () => ({ run: { phase: "idle", step: null, action: null, error: null, refusal: null, keptFolder: null, keptDamagedConfig: null }, backups: [], folder: "~/.gbrain-dock/backups" }),
    createBackup: started,
    restoreBackup: started,
    retryAttachments: started,
    finishRestore: started,
    getDatabase: async () => ({ isSupported: true, engine: "pglite", run: { phase: "idle", step: null, error: null, refusal: null, loss: null, canContinue: null, keptFolder: null, stopReason: null, isSearchLimited: false }, statusError: null, isInterrupted: false, canGoBack: false, result: null, owedConnection: null, currentDatabase: null, isOwnServer: false, ownServerProblem: null, isOffByUser: false, lastAddress: null }),
    checkDatabase: async (request) => ({ checks: [], plan: null, user: request.address.user, isThisComputer: false }),
    linkDatabasePages: async () => ({ isDone: true }),
    moveDatabase: started,
    inspectDatabaseMove: started,
    continueDatabaseMove: started,
    goBackDatabase: started,
    connectMovedDatabase: async () => ({ isDone: true }),
    getPrivateServer: async () => ({ isOffered: true, canMoveLater: true, isSetUp: false, isRunning: false, downloadBytes: 448_842_681, diskBytes: 1_078_000_000, servers: [], run: { phase: "idle", step: null, percent: null, error: null, plan: null } }),
    setUpPrivateServer: started,
    cancelPrivateServer: async () => ({ isDone: true }),
    useBuiltinDatabase: async () => ({ isDone: true }),
    startPrivateServer: async () => ({ isDone: true }),
    createDatabase: async () => ({ database: "gbrain_20260101", isCreated: true, sql: null }),
    getDatabaseWriter: async () => ({ isOwnedElsewhere: false, waitingSaves: 0 }),
    getWaitingSaves: async () => ({ count: 0, since: null, lockFolder: null, shownAfterSeconds: 60 }),
    getPagesSinceMove: async () => ({ pages: 0 }),
    chooseNewBrainServer: async () => ({ isReady: true, existingPages: null, schemaChange: null, checks: [] }),
    getDatabaseKept: async () => ({ databases: [], folders: [] }),
    getDatabaseLeftBehind: async () => ({ leftBehind: [], confirmation: null, hasOutsideFolders: false }),
    moveDatabaseBack: started,
    keepDatabase: async () => ({ isDone: true }),
  };
}
