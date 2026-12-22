// gbrain-dock sessions cleanup [--apply]   list (or soft-delete) stored sessions that are no conversation of a person
// gbrain-dock sessions keep <session id> [--apply]   keep one listed session
// gbrain-dock sessions restore [--apply]   put back what the cleanups of the last 72 hours removed
// The pages belong to the running `gbrain-dock serve` (it owns the brain), so these commands call its engine API.

import { DockError, ok, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";

export interface SessionsCommandDeps {
  fetch?: FetchLike;
  engine?: EngineClient | null;
}

export async function sessionsCommand(ctx: Ctx, args: ParsedArgs, deps: SessionsCommandDeps = {}): Promise<CommandResult> {
  const action = args.positionals[0] ?? "cleanup";
  if (action !== "cleanup" && action !== "restore" && action !== "keep") throw new DockError("bad_arguments", `unknown sessions action: ${action}`, "gbrain-dock sessions [cleanup|restore|keep <id>] [--apply]");
  const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
  if (!engine) throw new DockError("not_running", "gbrain-dock serve is not running; it owns the brain", "gbrain-dock serve  (or double-click gbrain-dock.exe)");
  if (action === "keep") {
    const sessionId = args.positionals[1];
    if (!sessionId) throw new DockError("bad_arguments", "keep needs a session id", "gbrain-dock sessions cleanup  (lists the ids)");
    return ctx.apply ? engine.call("POST", "/sessions/cleanup/keep", { sessionId }) : ok("sessions keep", "plan", { sessionId }, { next: "add --apply" });
  }
  if (action === "restore") return ctx.apply ? engine.call("POST", "/sessions/cleanup/restore", {}) : ok("sessions restore", "plan", null, { next: "gbrain-dock sessions restore --apply" });
  return ctx.apply ? engine.call("POST", "/sessions/cleanup", {}) : engine.call("GET", "/sessions/cleanup");
}
