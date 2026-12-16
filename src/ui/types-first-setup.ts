// The part of EngineAdapter behind the first-setup screens: what is on this PC, one copy plan, apply (copy > verify > repoint), undo.

import type { BrainDiscovery } from "../onboarding/brain-discovery.ts";
import type { BrainImportLedger, SearchByMeaning } from "../onboarding/brain-import.ts";
import type { RepointPlan } from "../onboarding/brain-repoint.ts";
import type { ImportRunState } from "../serve/api-brain-import.ts";

export interface FirstSetupPlan {
  source: string;
  target: string;
  sizeBytes: number;
  /** A failed check is an answer shown on screen: source_in_use, target_exists, not_enough_space, bad_arguments. */
  blockedBy: { code: string; message: string } | null;
  toolsOnOldBrain: RepointPlan;
  searchByMeaning: SearchByMeaning;
}

export interface FirstSetupApplied {
  ledger: BrainImportLedger;
  toolsStillOnOldBrain: RepointPlan["repointable"];
  repointSkipped: string[];
}

/** The copy as it runs: phase, bytes, and the result or the reason once it ended (from /brain-import/progress). */
export type FirstSetupProgress = ImportRunState;

export interface FirstSetupUndone {
  removedCopy: boolean;
  restoredTools: string[];
  keptTools: string[];
}

export interface FirstSetupViewMethods {
  discoverFirstSetup(): Promise<BrainDiscovery>;
  planFirstSetupImport(request: { source: string }): Promise<FirstSetupPlan>;
  /** Starts the copy as a job; follow it with progress. */
  applyFirstSetupImport(request: { source: string; repointTools: string[] }): Promise<{ started: true }>;
  firstSetupProgress(): Promise<FirstSetupProgress>;
  stopFirstSetupImport(): Promise<{ stopped: boolean }>;
  undoFirstSetupImport(): Promise<FirstSetupUndone>;
}
