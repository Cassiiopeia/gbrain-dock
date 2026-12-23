// What uninstall needs to know about Dock's own database: the folder it lives in, and a dump of it before it goes.

import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { dumpDatabase } from "../backup/postgres.ts";
import { findPostgresTools } from "../backup/postgres-tools.ts";
import { serverLayout } from "./private-server-layout.ts";
import { isProgramInstalled } from "./private-server-install.ts";
import { ownDatabaseUrls, isPrivateServerSetUp, privateServerPassword, startPrivateServer } from "./private-server.ts";

/** The folder holding the database, its record and its log; null when there is no database of Dock's. */
export const privateDatabaseFolder = (ctx: Ctx): string | null => (isPrivateServerSetUp(ctx) ? serverLayout(ctx).dataRoot : null);

/**
 * Every database of the server, dumped into `folder`. Without the program nothing can be running, so the folder
 * itself is copied then. Throws when neither works: nothing may be deleted without its copy.
 */
export async function backUpPrivateDatabase(ctx: Ctx, folder: string): Promise<void> {
  const layout = serverLayout(ctx);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!isProgramInstalled(layout)) return void cpSync(layout.dataRoot, join(folder, "data-folder"), { recursive: true, filter: (path) => !path.endsWith(".sock") });
  await startPrivateServer(ctx);
  const password = await privateServerPassword(ctx);
  const tools = await findPostgresTools(Number(serverLayout(ctx).data.split(/[\\/]/).pop()), ctx.env, [layout.bin]);
  for (const { name, url } of await ownDatabaseUrls(ctx)) await dumpDatabase(ctx, tools, url, password, join(folder, `${name}.dump`));
  if (!existsSync(folder)) throw new Error("the database was not copied");
}
