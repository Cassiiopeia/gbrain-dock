// Engine API routes of the gbrain-dock release update: the plan (GET /update), starting the self update (POST /update/apply)
// and its progress (GET /update/progress). The self update stops and restarts gbrain-dock itself (see self-update.ts).

import type { ParsedArgs } from "../cli.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { m } from "../core/i18n.ts";
import { readRepair } from "../onboarding/brain-repair-record.ts";
import type { SelfUpdater } from "./self-update.ts";

export type UpdateCommand = (ctx: Ctx, args: ParsedArgs) => Promise<CommandResult>;

export interface UpdateRouteDeps {
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
  /** Loads the update command for GET /update; returns null when this build has none. */
  loadUpdate?: () => Promise<UpdateCommand | null>;
  /** Self update behind POST /update/apply and GET /update/progress (absent: the update command swaps the files only). */
  selfUpdate?: Pick<SelfUpdater, "start" | "snapshot">;
}

async function defaultLoadUpdate(): Promise<UpdateCommand | null> {
  try {
    const mod = (await import("../commands/update.ts")) as Record<string, unknown>;
    return typeof mod.updateCommand === "function" ? (mod.updateCommand as UpdateCommand) : null;
  } catch {
    // A build without the update module serves the other routes and answers not_implemented here.
    return null;
  }
}

/** The update command, run inside the engine: it must not hand the request back to the engine (flag local). */
async function runUpdate(deps: UpdateRouteDeps, apply: boolean, flags: Record<string, string | boolean>): Promise<CommandResult> {
  const cmd = await (deps.loadUpdate ?? defaultLoadUpdate)();
  if (!cmd) throw new DockError("not_implemented", "update is not available in this build");
  return cmd(deps.requestCtx(apply), { command: "update", positionals: [], flags: { ...flags, local: true, ...(apply ? { apply: true } : {}) } });
}

export function updateRoutes(deps: UpdateRouteDeps): Record<string, (req: Request, url: URL) => Promise<CommandResult>> {
  return {
    "GET /update": () => runUpdate(deps, false, {}),
    "GET /update/progress": async () => {
      if (!deps.selfUpdate) throw new DockError("not_implemented", "this engine has no self update");
      return ok("update", "progress", deps.selfUpdate.snapshot());
    },
    "POST /update/apply": async (req) => {
      // The update restarts Dock, which would cut the repair off
      if (readRepair(deps.requestCtx(false))?.phase === "running") throw new DockError("bad_request", m("brainRepair.error.updateHeld"));
      if (!deps.selfUpdate) return runUpdate(deps, true, {});
      const text = await req.text();
      let request: { rollback?: unknown; source?: unknown } = {};
      try {
        request = text.trim() ? (JSON.parse(text) as typeof request) : {};
      } catch {
        throw new DockError("bad_request", "the request body is not valid JSON");
      }
      if (request.source !== undefined) throw new DockError("bad_request", "the update address is not accepted from a request; it is config update.source");
      return deps.selfUpdate.start(deps.requestCtx(true), { rollback: request.rollback === true });
    },
  };
}
