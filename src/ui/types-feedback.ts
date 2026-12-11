// The part of EngineAdapter behind the feedback screen: preview, send, and opening the issue page.

import type { FeedbackInput, FeedbackPreview, FeedbackResult, SentFeedback } from "../core/contract-feedback.ts";

export interface FeedbackViewMethods {
  /** What the form starts with: the sender name from git's global config (empty when there is none), the issue list address and whether screenshots can go along. */
  getFeedbackDefaults(): Promise<{ sender: string; listUrl: string; canAttachImages: boolean }>;
  /** The reports this PC prepared. */
  getSentFeedback(): Promise<{ items: SentFeedback[] }>;
  /** Takes one entry out of the list and deletes its saved files. */
  forgetFeedback(id: string): Promise<{ removed: boolean }>;
  /** What would be written (masked). Nothing leaves the PC. */
  previewFeedback(input: FeedbackInput): Promise<FeedbackPreview>;
  /** Saves the screenshots and logs in a local folder and opens the GitHub new-issue page with the text filled in. */
  sendFeedback(input: FeedbackInput): Promise<FeedbackResult>;
  /** Opens an issue page of the project in the default browser. */
  openFeedbackUrl(url: string): Promise<{ opened: boolean }>;
  /** Puts a saved screenshot on the clipboard (false when this system cannot). */
  copyFeedbackImage(path: string): Promise<{ copied: boolean }>;
  /** Shows a saved file in the file manager. */
  revealFeedbackPath(path: string): Promise<{ opened: boolean }>;
}
