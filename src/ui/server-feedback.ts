// /api/feedback* routes of the UI server: preview, send, open the issue page, the saved files.
// Returns the data to answer with, or undefined when the request is not a feedback route.

import type { FeedbackInput } from "../core/contract-feedback.ts";
import type { EngineAdapter } from "./types.ts";

export async function feedbackRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  if (method === "GET" && pathname === "/api/feedback/defaults") return { data: await api.getFeedbackDefaults() };
  if (method === "GET" && pathname === "/api/feedback/sent") return { data: await api.getSentFeedback() };
  if (method !== "POST") return undefined;
  switch (pathname) {
    case "/api/feedback/preview":
      return { data: await api.previewFeedback(await readBody<FeedbackInput>()) };
    case "/api/feedback/send":
      return { data: await api.sendFeedback(await readBody<FeedbackInput>()) };
    case "/api/feedback/forget":
      return { data: await api.forgetFeedback((await readBody<{ id: string }>()).id) };
    case "/api/feedback/open":
      return { data: await api.openFeedbackUrl((await readBody<{ url: string }>()).url) };
    case "/api/feedback/copy-image":
      return { data: await api.copyFeedbackImage((await readBody<{ path: string }>()).path) };
    case "/api/feedback/reveal":
      return { data: await api.revealFeedbackPath((await readBody<{ path: string }>()).path) };
    default:
      return undefined;
  }
}
