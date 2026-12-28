// Whether the brain is in a PostgreSQL database that other devices may use too. A new gbrain changes such a database for
// all of them the first time it opens it, and putting the program back does not put the database back.

import { brainDir } from "../core/brain.ts";
import { gbrainEnv, type Ctx } from "../core/context.ts";
import { outsideAddress, readBrainAddress } from "../core/database-address.ts";
import { isOwnServerUrl } from "./private-server.ts";

/** The address gbrain itself would open for this brain (its settings', else the variable Dock leaves it); null for a built-in database. */
function databaseUrlInUse(ctx: Ctx): string | null {
  const brain = brainDir(ctx);
  return readBrainAddress(brain).url ?? outsideAddress(brain, gbrainEnv(ctx))?.url ?? null;
}

/** Every PostgreSQL database but Dock's own private one counts: nothing says who else uses it. */
export function isSharedDatabase(ctx: Ctx): boolean {
  const url = databaseUrlInUse(ctx);
  return url !== null && !isOwnServerUrl(ctx, url);
}
