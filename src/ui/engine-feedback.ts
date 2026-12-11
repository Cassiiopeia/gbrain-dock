// The feedback screen of the UI over the engine API.

import type { FeedbackPreview, FeedbackResult, SentFeedback } from "../core/contract-feedback.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { FeedbackViewMethods } from "./types-feedback.ts";

export function feedbackMethods(calls: EngineCalls): FeedbackViewMethods {
  return {
    getFeedbackDefaults: () => calls.call<{ sender: string; listUrl: string; canAttachImages: boolean }>("GET", "/feedback/defaults"),
    getSentFeedback: () => calls.call<{ items: SentFeedback[] }>("GET", "/feedback/sent"),
    forgetFeedback: (id) => calls.call<{ removed: boolean }>("POST", "/feedback/forget", { id }),
    previewFeedback: (input) => calls.call<FeedbackPreview>("POST", "/feedback/preview", input),
    sendFeedback: (input) => calls.call<FeedbackResult>("POST", "/feedback/send", input),
    openFeedbackUrl: (url) => calls.call<{ opened: boolean }>("POST", "/feedback/open", { url }),
    copyFeedbackImage: (path) => calls.call<{ copied: boolean }>("POST", "/feedback/copy-image", { path }),
    revealFeedbackPath: (path) => calls.call<{ opened: boolean }>("POST", "/feedback/reveal", { path }),
  };
}
