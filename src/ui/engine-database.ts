// The database section of Settings over the engine API (/database/*).

import type { EngineCalls } from "./engine-calls.ts";
import type { DatabaseCheckAnswer, DatabaseView, DatabaseViewMethods } from "./types-database.ts";

export function databaseMethods(calls: EngineCalls): DatabaseViewMethods {
  const start = (path: string, body: unknown = {}) => calls.call<{ started: true }>("POST", path, body);
  return {
    getDatabase: () => calls.call<DatabaseView>("GET", "/database"),
    checkDatabase: (request) => calls.call<DatabaseCheckAnswer>("POST", "/database/check", request),
    createDatabase: (request) => calls.call("POST", "/database/new-database", request),
    getDatabaseKept: () => calls.call("GET", "/database/kept"),
    linkDatabasePages: () => calls.call<{ isDone: boolean }>("POST", "/database/link-pages", {}),
    moveDatabase: (planHash) => start("/database/move", { planHash }),
    inspectDatabaseMove: () => start("/database/inspect"),
    continueDatabaseMove: () => start("/database/continue"),
    goBackDatabase: (expect) => start("/database/go-back", { expect }),
    moveDatabaseBack: (request) => start("/database/move-back", request),
    connectMovedDatabase: () => calls.call<{ isDone: boolean }>("POST", "/database/connect", {}),
    getDatabaseLeftBehind: () => calls.call("GET", "/database/left-behind"),
    keepDatabase: () => calls.call<{ isDone: boolean }>("POST", "/database/keep", {}),
  };
}
