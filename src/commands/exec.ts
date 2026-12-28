// gbrain-dock exec -- gbrain ...: runs gbrain in a terminal with the environment Dock uses
// (the brain's folder and, for a PostgreSQL brain, its password from the OS secret store).

import { gbrainEnv, makeCtx } from "../core/context.ts";
import { isAddressHeld } from "../core/database-address.ts";
import { findBun, findGbrainCli } from "../core/gbrain.ts";
import { spawnHidden } from "../core/hidden-process.ts";

const USAGE = "usage: gbrain-dock exec [--home <folder>] -- gbrain <command> ...";

/** Arguments after "exec", untouched: flags after "--" belong to gbrain. Returns gbrain's exit code. */
export async function execGbrain(rest: string[]): Promise<number> {
  const separator = rest.indexOf("--");
  const own = separator < 0 ? [] : rest.slice(0, separator);
  const command = separator < 0 ? rest : rest.slice(separator + 1);
  const home = own[0] === "--home" ? own[1] : undefined;
  if (command[0] !== "gbrain" || (own.length > 0 && !home)) {
    console.error(USAGE);
    return 2;
  }
  const ctx = makeCtx({ home });
  const bun = findBun(ctx);
  const cli = findGbrainCli(ctx);
  if (!bun || !cli) {
    console.error("gbrain is not installed");
    return 127;
  }
  // "init" is how the person answers a held database variable
  if (command[1] !== "init" && isAddressHeld(ctx)) {
    console.error("gbrain was not started: a database variable on this computer waits for your answer on the GBrain-Dock dashboard");
    return 1;
  }
  const child = spawnHidden([bun, cli, ...command.slice(1)], { env: gbrainEnv(ctx, { BUN_BE_BUN: "1" }), stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  return child.exited;
}
