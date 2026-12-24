// gbrain-dock private-server [status|setup|start|stop]: the PostgreSQL that GBrain-Dock runs for the person.
// setup goes from nothing to a running server and, when there is no brain yet, makes the brain in it.

import { recorded } from "../core/action-log.ts";
import type { ParsedArgs } from "../cli.ts";
import { applyConfigPatch } from "./config.ts";
import { inspectBrain } from "../core/brain.ts";
import { DockError, ok, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { InstallProgress } from "../core/download.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { privateServerState, setUpPrivateServer, shareWithBrain, startPrivateServer, stopPrivateServer } from "../database/private-server.ts";
import { POSTGRES } from "../database/private-server-release.ts";
import { initBrain } from "./setup-brain.ts";

const USAGE = "gbrain-dock private-server [status|setup --apply|start|stop]";

/** To stderr, one line per step and per tenth of the download: stdout stays the result. */
function printProgress(): (progress: InstallProgress) => void {
  let last = "";
  return ({ phase, pct }) => {
    const line = pct === null ? phase : `${phase}: ${pct - (pct % 10)}%`;
    if (line !== last) console.error((last = line));
  };
}

async function setUp(ctx: Ctx): Promise<CommandResult> {
  const server = await setUpPrivateServer(ctx, printProgress());
  const brain = inspectBrain(ctx);
  const data = { ...server, dataDir: (await privateServerState(ctx)).dataDir };
  // A brain that exists stays where it is: moving it is a separate step the person asks for
  if (brain.initialized) return ok("private-server setup", "applied", { ...data, brain: `left as it was (${brain.detail})` }, { apply: true });
  const gbrain = makeGbrainRunner(ctx);
  if (!gbrain.locate()) {
    // As on the screen: the setup that installs gbrain then makes the new brain in this server, not in the built-in database
    applyConfigPatch(ctx, { database: { newBrain: "private" } });
    return ok("private-server setup", "applied", { ...data, brain: "not made: gbrain is not installed" }, { apply: true, next: "gbrain-dock setup --install --apply" });
  }
  if (!server.checks.every((check) => check.isOk)) throw new DockError("internal", `the new server did not pass: ${server.checks.filter((check) => !check.isOk).map((check) => `${check.id} ${check.detail ?? ""}`).join(", ")}`);
  await shareWithBrain(ctx);
  await initBrain(ctx, gbrain, server.url);
  return ok("private-server setup", "applied", { ...data, brain: inspectBrain(ctx).detail }, { apply: true });
}

export async function privateServerCommand(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  const action = args.positionals[0] ?? "status";
  if (action === "status") return ok("private-server", "status", await privateServerState(ctx));
  if (action === "start") {
    const url = await recorded(ctx, "database.private-start", {}, () => startPrivateServer(ctx));
    if (!url) throw new DockError("bad_arguments", "there is no database to start yet", "gbrain-dock private-server setup --apply");
    return ok("private-server start", "applied", await privateServerState(ctx), { apply: true });
  }
  if (action === "stop") {
    await recorded(ctx, "database.private-stop", { reason: "turned off by the person" }, () => stopPrivateServer(ctx, { isByUser: true }));
    return ok("private-server stop", "applied", await privateServerState(ctx), { apply: true });
  }
  if (action !== "setup") throw new DockError("bad_arguments", `unknown private-server action: ${action}`, USAGE);
  if (!ctx.apply) {
    return ok("private-server setup", "plan", { downloads: `PostgreSQL ${POSTGRES.version} from EDB, ${Math.round(POSTGRES.zipBytes / 1e6)} MB`, listens: "this computer only", administratorRights: "not needed" }, { next: "gbrain-dock private-server setup --apply" });
  }
  return setUp(ctx);
}
