// The part of EngineAdapter behind the first-setup screens: what is on this PC, one copy plan, apply (copy > verify > repoint), undo, and the answer about the user's own gbrain.

import type { BrainDiscovery } from "../onboarding/brain-discovery.ts";
import type { ExistingGbrainView } from "../onboarding/existing-gbrain.ts";
import type { ExistingGbrainJob } from "../onboarding/existing-gbrain-choice.ts";
import type { BrainImportLedger, SearchByMeaning } from "../onboarding/brain-import.ts";
import type { RepointPlan } from "../onboarding/brain-repoint.ts";
import type { ImportRunState } from "../serve/api-brain-import.ts";

export interface FirstSetupPlan {
  source: string;
  target: string;
  sizeBytes: number;
  /** A failed check is an answer shown on screen: source_in_use, target_exists, not_enough_space, bad_arguments. */
  blockedBy: { code: string; message: string } | null;
  /** False when a brain Dock does not own sits where an empty one would go. */
  canStartEmpty: boolean;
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

/** A copy that can still be undone, and the tools it moved. */
export interface FirstSetupUndoable {
  record: {
    source: string;
    tools: { tool: string; file: string }[];
    /** The brain the app opens after the undo. */
    after: { folder: string; hasBrain: boolean; isSource: boolean };
  } | null;
}

export interface FirstSetupUndone {
  removedCopy: boolean;
  /** Where the copy was set aside; nothing deletes it. */
  keptCopyFolder?: string | null;
  restoredTools: string[];
  keptTools: string[];
}

/** The answer on the existing-gbrain screen: use it as is (with the jobs switched on), start a separate new one, or decide later. */
export interface ExistingGbrainAnswer {
  choice: "use-as-is" | "separate" | "later";
  jobs?: ExistingGbrainJob[];
}

export interface FirstSetupViewMethods {
  /** The gbrain already on this PC and the answer given so far. */
  getExistingGbrain(): Promise<ExistingGbrainView>;
  useFolderBrain(): Promise<{ chosen: true }>;
  answerExistingGbrain(request: ExistingGbrainAnswer): Promise<ExistingGbrainView>;
  discoverFirstSetup(): Promise<BrainDiscovery>;
  planFirstSetupImport(request: { source: string }): Promise<FirstSetupPlan>;
  /** Starts the copy as a job; follow it with progress. */
  applyFirstSetupImport(request: { source: string; repointTools: string[] }): Promise<{ started: true }>;
  firstSetupProgress(): Promise<FirstSetupProgress>;
  stopFirstSetupImport(): Promise<{ stopped: boolean }>;
  getUndoableImport(): Promise<FirstSetupUndoable>;
  undoFirstSetupImport(): Promise<FirstSetupUndone>;
}
