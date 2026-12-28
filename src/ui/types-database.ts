// The database section of Settings: where the brain is kept and the move to PostgreSQL.

import type { PostgresAddress } from "../database/address.ts";
import type { KeptCopies } from "../database/kept-copies.ts";
import type { WriterOwner } from "../database/writer-owner.ts";
import type { WaitingSaves } from "../serve/waiting-saves.ts";
import type { NewDatabase } from "../database/new-database.ts";
import type { LocalServer } from "../database/local-servers.ts";
import type { DatabaseCheck } from "../database/checks.ts";
import type { MoveBackStep } from "../database/move-back.ts";
import type { Inventory } from "../database/move-back-inventory.ts";
import type { RefusalReason } from "../database/move-refusal.ts";
import type { MovePlan, MoveResult, MoveStep, RollbackLoss } from "../database/move.ts";

export interface DatabaseRun {
  phase: "idle" | "moving" | "movingBack" | "recovering" | "done" | "failed";
  step: MoveStep | MoveBackStep | null;
  error: string | null;
  /** A refusal the screen can say in its own language; null for other errors. */
  refusal: { reason: RefusalReason; values: Record<string, string | number> } | null;
  /** Going back would drop these writes: shown, and dropped only after a yes. */
  loss: RollbackLoss | null;
  /** After looking at an interrupted move; null when not looked at yet. */
  canContinue: boolean | null;
  /** Why it cannot: something was saved here since, or the target stopped half set up. */
  stopReason: "writes" | "targetSchema" | null;
  /** After moving back: the old brain folder, kept until the person deletes it. */
  keptFolder: string | null;
  /** After moving back: the search index could not be made again, so search is by words only. */
  isSearchLimited: boolean;
  /** The move's work is done and the gbrain server is being started again. */
  isWaitingServer?: boolean;
}

/** Why Dock's own server could not be set up or started. */
export type ServerReason = "gone" | "password" | "library" | "runtime" | "folder" | "space" | "changed" | "busy" | "network" | "stopped" | "damaged" | "unreadable" | "other";

export interface PrivateServerRun {
  phase: "idle" | "installing" | "ready" | "failed";
  step: "download" | "unpack" | "prepare" | null;
  percent: number | null;
  error: ServerReason | null;
  /** After setting up: the move that can start now. */
  plan: MovePlan | null;
}

export interface PrivateServerView {
  /** false where Dock does not set PostgreSQL up yet. */
  isOffered: boolean;
  /** false where a brain made on this PC cannot be moved to PostgreSQL afterwards. */
  canMoveLater: boolean;
  isSetUp: boolean;
  isRunning: boolean;
  downloadBytes: number;
  diskBytes: number;
  /** Other servers running on this computer. */
  servers: LocalServer[];
  run: PrivateServerRun;
}

export interface DatabaseView {
  isSupported: boolean;
  engine: string | null;
  /** The brain's or Dock's settings are there and cannot be read: where the brain is stays unsaid. */
  isSettingsUnreadable?: boolean;
  run: DatabaseRun;
  /** gbrain could not say how the move stands. */
  statusError: string | null;
  isInterrupted: boolean;
  canGoBack: boolean;
  /** Moved back, but Dock's token or the AI tools are still owed; the reason of the last try. */
  owedConnection: { reason: string } | null;
  /** host:port/database while the brain is on PostgreSQL. */
  currentDatabase: string | null;
  /** The brain is in the server Dock runs on this computer. */
  isOwnServer: boolean;
  /** That server is not running: why, for the screen. */
  ownServerProblem: ServerReason | null;
  /** The person turned Dock's database off: not a problem, only off. */
  isOffByUser: boolean;
  /** The server last moved to, to fill the form again. */
  lastAddress: PostgresAddress | null;
  result: MoveResult | null;
}

export interface DatabaseCheckAnswer {
  checks: DatabaseCheck[];
  plan: MovePlan | null;
  user: string;
  isThisComputer: boolean;
}

export interface NewBrainAnswer {
  /** The first setup will make or attach the brain there. */
  isReady: boolean;
  /** The database holds a brain with this many pages. */
  existingPages: number | null;
  /** For a brain already there: whether attaching rebuilds its database for this PC's GBrain; null without a brain. */
  schemaChange: "will" | "none" | "unknown" | null;
  /** What is wrong with the server, when not ready. */
  checks: DatabaseCheck[];
}

export interface DatabaseViewMethods {
  getDatabase(): Promise<DatabaseView>;
  /** Changes nothing on the server and stores nothing: the password is kept when a move starts. */
  checkDatabase(request: { address: PostgresAddress; password: string }): Promise<DatabaseCheckAnswer>;
  /** A fresh database beside a filled one; answers with SQL when the user may not make one. */
  createDatabase(request: { address: PostgresAddress; password: string }): Promise<NewDatabase>;
  /** Databases and brain folders the moves left behind; read-only. */
  getDatabaseKept(): Promise<KeptCopies>;
  getPrivateServer(): Promise<PrivateServerView>;
  setUpPrivateServer(): Promise<{ started: true }>;
  cancelPrivateServer(): Promise<{ isDone: boolean }>;
  useBuiltinDatabase(): Promise<{ isDone: boolean }>;
  startPrivateServer(): Promise<{ isDone: boolean }>;
  /** Whether another computer writes this brain, and what waits for it. */
  getDatabaseWriter(): Promise<WriterOwner>;
  /** Saves gbrain took and has not written yet, once the oldest has waited longer than the time given in the answer. */
  getWaitingSaves(): Promise<WaitingSaves>;
  /** How many pages were written since the move: the old copy does not have them. */
  /** pages null: the move left no time to count from. */
  getPagesSinceMove(): Promise<{ pages: number | null }>;
  chooseNewBrainServer(request: { address: PostgresAddress; password: string; useExisting?: boolean }): Promise<NewBrainAnswer>;
  linkDatabasePages(): Promise<{ isDone: boolean }>;
  moveDatabase(planHash: string): Promise<{ started: true }>;
  inspectDatabaseMove(): Promise<{ started: true }>;
  continueDatabaseMove(): Promise<{ started: true }>;
  goBackDatabase(expect?: string): Promise<{ started: true }>;
  keepDatabase(): Promise<{ isDone: boolean }>;
  moveDatabaseBack(request: { confirmation: string | null }): Promise<{ started: true }>;
  connectMovedDatabase(): Promise<{ isDone: boolean }>;
  /** What moving back would not bring along, with numbers; read-only. */
  getDatabaseLeftBehind(): Promise<Pick<Inventory, "leftBehind" | "confirmation" | "hasOutsideFolders">>;
}
