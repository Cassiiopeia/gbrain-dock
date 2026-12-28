// What uninstall needs to know about Dock's own database: the folder it lives in, and a dump of it before it goes.

import { cpSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { dumpDatabase } from "../backup/postgres.ts";
import { findPostgresTools } from "../backup/postgres-tools.ts";
import { isBrainMadeByDock, recordedOwnBrains } from "../uninstall/manifest.ts";
import { listAsideFolders } from "./aside-folder.ts";
import { readDatabaseUrl } from "./kept-copies.ts";
import { serverLayout } from "./private-server-layout.ts";
import { isProgramInstalled } from "./private-server-install.ts";
import { isOwnServerUrl, ownDatabaseUrls, isPrivateServerSetUp, privateServerPassword, startPrivateServer } from "./private-server.ts";

/** The folder holding the database, its record and its log; null when there is no database of Dock's. */
export const privateDatabaseFolder = (ctx: Ctx): string | null => (isPrivateServerSetUp(ctx) ? serverLayout(ctx).dataRoot : null);

/** The database address a brain folder names, or null; "" (an address that cannot be read) for settings that cannot be read. */
function databaseUrlIn(brainFolder: string): string | null {
  const file = join(brainFolder, "config.json");
  const read = readJsonObject(file);
  if (read.state !== "ok") return existsSync(file) ? "" : null;
  return typeof read.value.database_url === "string" ? read.value.database_url : null;
}

/**
 * Whether a brain the person made themselves has pages in this server: it was moved in, or it was and was moved out
 * again (its set-aside folder still names the database). Such a server folder is never deleted.
 */
export function holdsOwnBrain(ctx: Ctx): boolean {
  const own = [join(ctx.gbrainHome, ".gbrain"), join(ctx.home, ".gbrain"), ...recordedOwnBrains(ctx)].filter((dir) => existsSync(dir) && !isBrainMadeByDock(ctx, dir));
  const folders = own.flatMap((dir) => [dir, ...listAsideFolders(dir).map((aside) => aside.path)]);
  return folders.some((folder) => {
    const url = databaseUrlIn(folder);
    // An address that cannot be read may be this server's: keeping is the side nothing is lost on
    return url !== null && (readDatabaseUrl(url) === null || isOwnServerUrl(ctx, url));
  });
}

/** The databases whose dump is not there or empty. */
export const missingDumps = (folder: string, names: string[]): string[] => names.filter((name) => !(existsSync(join(folder, `${name}.dump`)) && statSync(join(folder, `${name}.dump`)).size > 0));

/**
 * Every database of the server, dumped into `folder`. Without the program nothing can be running, so the folder
 * itself is copied then. Throws when neither works: nothing may be deleted without its copy.
 */
export async function backUpPrivateDatabase(ctx: Ctx, folder: string): Promise<void> {
  const layout = serverLayout(ctx);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!isProgramInstalled(layout)) {
    const copy = join(folder, "data-folder");
    cpSync(layout.dataRoot, copy, { recursive: true, filter: (path) => !path.endsWith(".sock") });
    if (!existsSync(join(copy, relative(layout.dataRoot, layout.data), "PG_VERSION"))) throw new Error("the database was not copied");
    return;
  }
  await startPrivateServer(ctx);
  const password = await privateServerPassword(ctx);
  const tools = await findPostgresTools(Number(serverLayout(ctx).data.split(/[\\/]/).pop()), ctx.env, [layout.bin]);
  const databases = await ownDatabaseUrls(ctx);
  for (const { name, url } of databases) await dumpDatabase(ctx, tools, url, password, join(folder, `${name}.dump`));
  const missing = missingDumps(folder, databases.map((database) => database.name));
  if (!databases.length || missing.length) throw new Error(`the database was not copied${missing.length ? `: ${missing.join(", ")}` : ""}`);
}
