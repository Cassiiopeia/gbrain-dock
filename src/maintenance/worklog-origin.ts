// Which worklog pages gbrain-dock wrote itself. A page's own summarized_by names a model, but pages made by the earlier
// summary service carry model names too; this record (worklog-origin.json) is what tells them apart.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

export interface WorklogOrigin {
  provider: string;
  model: string;
  /** When gbrain-dock wrote the page. */
  at: string;
}

type OriginCtx = Pick<Ctx, "stateDir">;

const originPath = (ctx: OriginCtx) => join(ctx.stateDir, "worklog-origin.json");

/** Pages by "<date>/<id>" (the worklog slug without its prefix). */
export function readWorklogOrigins(ctx: OriginCtx): Record<string, WorklogOrigin> {
  const read = readJsonObject(originPath(ctx));
  return read.state === "ok" ? (read.value as Record<string, WorklogOrigin>) : {};
}

export function recordWorklogOrigin(ctx: OriginCtx, key: string, origin: WorklogOrigin): void {
  writeJsonAtomic(originPath(ctx), { ...readWorklogOrigins(ctx), [key]: origin });
}
