// The database section of Settings: where the brain is kept and the move to PostgreSQL.

import type { PostgresAddress } from "../database/address.ts";
import type { DatabaseCheck } from "../database/checks.ts";
import type { MovePlan, MoveResult, MoveStep, RollbackLoss } from "../database/move.ts";

export interface DatabaseRun {
  phase: "idle" | "moving" | "recovering" | "done" | "failed";
  step: MoveStep | null;
  error: string | null;
  /** Going back would drop these writes: shown, and dropped only after a yes. */
  loss: RollbackLoss | null;
  /** After looking at an interrupted move; null when not looked at yet. */
  canContinue: boolean | null;
}

export interface DatabaseView {
  isSupported: boolean;
  engine: string | null;
  run: DatabaseRun;
  isInterrupted: boolean;
  canGoBack: boolean;
  result: MoveResult | null;
}

export interface DatabaseCheckAnswer {
  checks: DatabaseCheck[];
  plan: MovePlan | null;
  user: string;
  isThisComputer: boolean;
}

export interface DatabaseViewMethods {
  getDatabase(): Promise<DatabaseView>;
  /** Changes nothing on the server: the password is kept only when every check passed. */
  checkDatabase(request: { address: PostgresAddress; password: string }): Promise<DatabaseCheckAnswer>;
  linkDatabasePages(): Promise<{ isDone: boolean }>;
  moveDatabase(planHash: string): Promise<{ started: true }>;
  inspectDatabaseMove(): Promise<{ started: true }>;
  continueDatabaseMove(): Promise<{ started: true }>;
  goBackDatabase(expect?: string): Promise<{ started: true }>;
}
