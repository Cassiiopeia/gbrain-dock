// Where feedback goes: the new-issue page of this project on GitHub, opened in the browser with the report filled in.

import { RELEASES_PAGE } from "../core/endpoints.ts";
import { GITHUB_REPO } from "../core/product.ts";
import type { FeedbackKind } from "../core/contract-feedback.ts";

const ORIGIN = new URL(RELEASES_PAGE).origin;

/** The issue list of the project: shown as "view issues". */
export const ISSUE_LIST_URL = `${ORIGIN}/${GITHUB_REPO}/issues`;
export const NEW_ISSUE_URL = `${ISSUE_LIST_URL}/new`;

/** GitHub's default labels; applied when the signed-in user may set labels, ignored otherwise. */
export const KIND_LABEL: Record<FeedbackKind, string> = { bug: "bug", suggestion: "enhancement" };
/** Message key of the kind's name in the report. */
export const KIND_TEXT_KEY: Record<FeedbackKind, string> = { bug: "feedback-draft.bug", suggestion: "feedback-draft.suggestion" };

/** Longest address the browser path builds (encoded); shell launchers and proxies refuse much more than this. */
export const MAX_URL_LENGTH = 6000;

/** True for an address of this project's issue pages: the only addresses the screen may ask the app to open. */
export function isFeedbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === ORIGIN && url.protocol === "https:" && url.pathname.toLowerCase().startsWith(`/${GITHUB_REPO.toLowerCase()}/issues`);
  } catch {
    // Not an absolute address.
    return false;
  }
}
