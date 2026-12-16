// Engine API routes about knowledge stores: the connected team stores, admin mode, the first-run guide and the legacy connection notice.

import { adminRoutes } from "./api-admin.ts";
import { brainRoutes } from "./api-brains.ts";
import { legacyNoticeRoutes } from "./api-legacy-notice.ts";
import { setupRoutes, type SetupRouteDeps } from "./api-setup.ts";
import type { RouteHandler } from "./api-system.ts";

export function storeRoutes(deps: SetupRouteDeps): Record<string, RouteHandler> {
  const shared = { requestCtx: deps.requestCtx, fetch: deps.fetch };
  return { ...brainRoutes(shared), ...adminRoutes(shared), ...setupRoutes(deps), ...legacyNoticeRoutes(shared) };
}
