// Whether summaries can happen at all: screens promise them only when an AI connection is set.

import { apiFetch } from "../core.js";

/** true only when the answer says no AI is connected; an unreadable answer keeps the usual wording. */
export async function isAiMissing(signal) {
  const llm = await apiFetch("/api/llm", { signal }).catch(() => null);
  return llm !== null && !llm.provider;
}
