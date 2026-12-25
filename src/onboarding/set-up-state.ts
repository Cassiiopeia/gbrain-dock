// Whether this PC needs the first-run guide at all: a local store that is ready, or a connected team store.

import { inspectBrain } from "../core/brain.ts";
import { loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { hasSecret } from "../core/secrets.ts";

export const isLocalStoreReady = (ctx: Ctx): boolean => inspectBrain(ctx).initialized;

export const isSetUp = (ctx: Ctx): boolean => isLocalStoreReady(ctx) || loadConfig(ctx.stateDir).teamBrains.length > 0;

/** Unreadable config.json on a brain set up here: shown as a problem, not as a new install. */
export const isBrainConfigDamaged = (ctx: Ctx): boolean => inspectBrain(ctx).configFile.state === "invalid" && hasSecret(ctx, "mcp-token");
