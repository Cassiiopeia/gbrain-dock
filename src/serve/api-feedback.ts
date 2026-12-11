// Engine API routes of the feedback form: the preview of what would be sent, the prepared GitHub issue page, the list of
// reports this PC prepared and the helpers for the saved screenshots.

import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { getSecret } from "../core/secrets.ts";
import type { AppLog } from "../core/app-log.ts";
import { ISSUE_LIST_URL, isFeedbackUrl } from "../feedback/constants.ts";
import { defaultSender } from "../feedback/sender.ts";
import { copyFeedbackImage, forgetFeedback, listSentFeedback, parseFeedbackInput, previewFeedback, revealFeedbackPath, sendFeedback, type FeedbackDeps } from "../feedback/send.ts";
import type { SystemSources } from "../feedback/system-info.ts";
import { exportLogs } from "../logs/export.ts";
import { makeMasker } from "../logs/mask.ts";
import { body, type RouteHandler } from "./api-system.ts";

export interface FeedbackRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** The UI session token: masked wherever it shows up. */
  uiToken: string;
  system: SystemSources;
  diagnostics: () => Promise<Record<string, unknown>>;
  openUrl: (url: string) => Promise<boolean>;
  revealFile: (path: string) => void;
  log?: AppLog;
}

export function feedbackRoutes(deps: FeedbackRouteDeps): Record<string, RouteHandler> {
  const secrets = async (ctx: Ctx) => [await getSecret(ctx, "api-key"), await getSecret(ctx, "mcp-token"), await getSecret(ctx, "update-token"), deps.uiToken];
  const feedbackDeps = (): FeedbackDeps => {
    const ctx = deps.requestCtx(false);
    return {
      ctx,
      makeMask: async () => makeMasker(ctx, await secrets(ctx)),
      system: deps.system,
      exportZip: () => exportLogs(ctx, { diagnostics: deps.diagnostics, secrets: () => secrets(ctx) }),
      openUrl: deps.openUrl,
      revealFile: deps.revealFile,
      log: deps.log,
    };
  };
  return {
    "GET /feedback/defaults": async () => ok("feedback", "status", { ...(await defaultSender()), listUrl: ISSUE_LIST_URL, canAttachImages: true }),
    "GET /feedback/sent": async () => ok("feedback", "status", { items: listSentFeedback(feedbackDeps()) }),
    "POST /feedback/preview": async (req) => ok("feedback", "status", await previewFeedback(feedbackDeps(), parseFeedbackInput(await body<unknown>(req)))),
    "POST /feedback/send": async (req) => ok("feedback", "applied", await sendFeedback(feedbackDeps(), parseFeedbackInput(await body<unknown>(req))), { apply: true }),
    "POST /feedback/forget": async (req) => ok("feedback", "applied", forgetFeedback(feedbackDeps(), (await body<{ id?: unknown }>(req)).id), { apply: true }),
    "POST /feedback/copy-image": async (req) => ok("feedback", "applied", await copyFeedbackImage(feedbackDeps(), (await body<{ path?: unknown }>(req)).path), { apply: true }),
    "POST /feedback/reveal": async (req) => ok("feedback", "applied", revealFeedbackPath(feedbackDeps(), (await body<{ path?: unknown }>(req)).path), { apply: true }),
    "POST /feedback/open": async (req) => {
      const request = await body<{ url?: unknown }>(req);
      if (typeof request.url !== "string" || !isFeedbackUrl(request.url)) throw new DockError("bad_request", m("api.feedback.badUrl"));
      return ok("feedback", "applied", { opened: await deps.openUrl(request.url) }, { apply: true });
    },
  };
}
