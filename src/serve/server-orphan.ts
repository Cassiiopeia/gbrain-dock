// Orphan cleanup for the gbrain server: kills only the pid our own pid file names, and only while it is still a gbrain HTTP server on our port.

import type { Ctx } from "../core/context.ts";
import { isGbrainHttpServer, type ProcessOps } from "./proc.ts";
import { clearServerPid, readServerPid, type RedactedLog } from "./runtime.ts";

/** Kill a server left behind by an earlier supervisor run, only if our pid file names it and it still is one. */
export async function killOrphanServer(ctx: Ctx, proc: ProcessOps, port: number, log: RedactedLog): Promise<{ killed: number | null; note: string | null }> {
  const record = readServerPid(ctx);
  if (!record) return { killed: null, note: null };
  if (!proc.isAlive(record.pid)) {
    clearServerPid(ctx);
    return { killed: null, note: `stale pid file (pid ${record.pid} is gone)` };
  }
  const cmdline = await proc.commandLine(record.pid);
  if (record.port !== port || !isGbrainHttpServer(cmdline, port)) {
    clearServerPid(ctx);
    return { killed: null, note: `pid ${record.pid} from the pid file is not a gbrain HTTP server on port ${port}; left untouched` };
  }
  await proc.killTree(record.pid);
  clearServerPid(ctx);
  log.write("gbrain-dock", `killed orphaned gbrain server pid ${record.pid}`);
  await Bun.sleep(500);
  return { killed: record.pid, note: null };
}
