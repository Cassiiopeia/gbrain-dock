// Types of the feedback API (POST /feedback/preview, /feedback/send, /feedback/open): what the user wrote, what would be
// sent, and where it went. The report is composed on this PC and opened as a prefilled GitHub issue; nothing is sent by
// the product itself.

import { m } from "./i18n.ts";

export type FeedbackKind = "bug" | "suggestion";

export const FEEDBACK_KINDS: readonly FeedbackKind[] = ["bug", "suggestion"];
export const FEEDBACK_TITLE_MAX = 120;
export const FEEDBACK_BODY_MAX = 4000;
export const FEEDBACK_IMAGE_MAX_COUNT = 5;
export const FEEDBACK_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const FEEDBACK_SENDER_MAX = 60;

/** One screenshot: its file name and its bytes in base64. */
export interface FeedbackImage {
  name: string;
  data: string;
}

/** What the user filled in. */
export interface FeedbackInput {
  kind: FeedbackKind;
  title: string;
  body: string;
  /** The masked log zip is saved next to the report. */
  attachLogs: boolean;
  /** Versions, OS, connected AI tools and the recent error summary go along. */
  includeSystem: boolean;
  /** Written without a name: sender is ignored. */
  anonymous?: boolean;
  /** Name shown as the sender. */
  sender: string;
  /** Screenshots (png, jpg, gif, webp); saved in a local folder to drag into the issue. */
  images?: FeedbackImage[];
}

/** The one way a sender is written in the report, the preview and the sent list. */
export function senderText(input: Pick<FeedbackInput, "sender" | "anonymous">): string {
  if (input.anonymous || !input.sender) return m("feedback.anonymous");
  return input.sender;
}

/** One report this PC prepared and opened, kept in the sent list. */
export interface SentFeedback {
  id: string;
  /** Masked title as written. */
  title: string;
  sender: string;
  sentAt: string;
  /** The prefilled new-issue address; the list offers it again. */
  url: string;
  /** Local folder with the saved screenshots and log zip; null when nothing was saved. */
  folder: string | null;
  /** Saved screenshot files; the list copies or shows them again. */
  imagePaths: string[];
  zipPath: string | null;
}

/** What would be written, exactly as it will appear (everything already masked). */
export interface FeedbackPreview {
  delivery: "browser";
  title: string;
  /** The sender as it will be written. */
  sender: string;
  description: string;
  labels: string[];
  attachLogs: boolean;
  /** File names of the screenshots saved next to the report. */
  imageNames: string[];
  /** The text was cut to fit a browser address. */
  isShortened: boolean;
  /** Where the issue goes, for the screen's one-line hint. */
  target: string;
}

export interface FeedbackResult {
  mode: "browser";
  /** The prefilled new-issue page (the screen offers it again when the browser did not open). */
  url: string;
  /** The browser could be told to open the page (false in headless runs). */
  isBrowserOpened: boolean;
  isShortened: boolean;
  /** Folder holding the saved screenshots and log zip; null when nothing was saved. */
  folder: string | null;
  /** Saved screenshot files, in the order given. */
  imagePaths: string[];
  /** The log zip left for the user to drag onto the page; null when no logs were asked for or the zip failed. */
  zipPath: string | null;
  /** The zip could not be made (one sentence); null otherwise. */
  zipError: string | null;
  /** Screenshots that could not be saved. */
  imagesFailed: string[];
}
