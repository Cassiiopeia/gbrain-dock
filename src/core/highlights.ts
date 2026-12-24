// The cards that point an existing user at a feature, in the order they are offered. A card is shown when its
// feature works here and was not used yet; once answered it never returns.

export const HIGHLIGHT_IDS = ["conversationSaving", "backup", "postgresql"] as const;
export type HighlightId = (typeof HIGHLIGHT_IDS)[number];

export interface HighlightFacts {
  /** A connected tool's conversations are not being saved, and saving was not switched off as a whole. */
  isSavingOff: boolean;
  hasBackup: boolean;
  isOnBuiltInDatabase: boolean;
  /** Moving to PostgreSQL works on this computer (macOS for now). */
  canMoveDatabase: boolean;
}

const IS_OFFERED: Record<HighlightId, (facts: HighlightFacts) => boolean> = {
  conversationSaving: (facts) => facts.isSavingOff,
  backup: (facts) => !facts.hasBackup,
  postgresql: (facts) => facts.isOnBuiltInDatabase && facts.canMoveDatabase,
};

export const isHighlightId = (id: unknown): id is HighlightId => (HIGHLIGHT_IDS as readonly unknown[]).includes(id);

export const nextHighlight = (facts: HighlightFacts, answered: readonly string[]): HighlightId | null =>
  HIGHLIGHT_IDS.find((id) => !answered.includes(id) && IS_OFFERED[id](facts)) ?? null;
