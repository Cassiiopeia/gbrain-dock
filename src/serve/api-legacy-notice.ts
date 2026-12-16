// Engine API routes of the one-time notice about AI tools an older version connected without asking.

import type { Ctx } from "../core/context.ts";
import { ok } from "../core/contract.ts";
import { harnessCommand } from "../commands/harness.ts";
import { markLegacyNoticeAnswered, readLegacyNotice } from "../harness/legacy-notice.ts";
import { body, type RouteHandler } from "./api-system.ts";

export interface LegacyNoticeRouteDeps {
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
}

export function legacyNoticeRoutes(deps: LegacyNoticeRouteDeps): Record<string, RouteHandler> {
  return {
    "GET /harness/legacy-notice": async () => ok("harness", "status", readLegacyNotice(deps.requestCtx(false))),
    "POST /harness/legacy-notice/answer": async (req) => {
      // Tools to disconnect (everything not listed stays connected); the notice closes only when every disconnect worked
      const { disconnect } = await body<{ disconnect?: { harness: string; target: string }[] }>(req);
      const pending = readLegacyNotice(deps.requestCtx(false)).connections;
      const failed: string[] = [];
      for (const wanted of disconnect ?? []) {
        const known = pending.find((entry) => entry.harness === wanted.harness && entry.target === wanted.target);
        if (!known) continue;
        const result = await harnessCommand(deps.requestCtx(true), { action: "remove", harness: known.harness, target: known.target });
        if (!result.ok) failed.push(known.label);
      }
      if (!failed.length) markLegacyNoticeAnswered(deps.requestCtx(true));
      return ok("harness", failed.length ? "partial" : "applied", { failed }, { apply: !failed.length });
    },
  };
}
