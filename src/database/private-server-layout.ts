// Where the private server lives. The program sits inside Dock's program folder; the database sits next to that folder,
// so removing or replacing the program never removes the person's pages.

import { basename, dirname, join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { POSTGRES } from "./private-server-release.ts";

export interface ServerLayout {
  program: string;
  bin: string;
  share: string;
  dataRoot: string;
  data: string;
  record: string;
  log: string;
  lock: string;
  /** Present while the person keeps the database off. */
  userStop: string;
}

export function serverLayout(ctx: Pick<Ctx, "installDir">): ServerLayout {
  const program = join(ctx.installDir, "postgres", POSTGRES.version);
  const dataRoot = join(dirname(ctx.installDir), `${basename(ctx.installDir)}-database`);
  return {
    program,
    bin: join(program, "bin"),
    share: join(program, "share"),
    dataRoot,
    data: join(dataRoot, POSTGRES.major),
    record: join(dataRoot, "server.json"),
    log: join(dataRoot, "server.log"),
    lock: join(dataRoot, "server.lock"),
    userStop: join(dataRoot, "stopped-by-user"),
  };
}
