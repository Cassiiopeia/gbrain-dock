// gbrain-dock setup detect   what this PC already has (reads only, asks nothing)
// gbrain-dock setup modes    the ways of using the app and their steps

import { ok, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { ParsedArgs } from "../cli.ts";
import { detectSetup } from "../onboarding/detect.ts";
import { buildSetupRegistry } from "../onboarding/modes.ts";

export async function setupGuideCommand(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  if (args.positionals[0] === "modes") return ok("setup", "status", { modes: buildSetupRegistry().view() });
  return ok("setup", "status", await detectSetup(ctx));
}
