// The logs of the boxes of the running e2e case, masked. Read before a box is deleted, printed only when its case fails.

import { join } from "node:path";
import { appLogPath } from "../src/core/app-log.ts";
import type { Ctx } from "../src/core/context.ts";
import { maskedSecrets } from "../src/core/secrets.ts";
import { makeMasker } from "../src/logs/mask.ts";
import { serverLogPath, tailFile } from "../src/serve/runtime.ts";

export const boxLogs: string[] = [];

export async function keepLogs(home: string, stateDir: string): Promise<void> {
  const ctx = { home, installDir: join(home, "AppData", "Local", "gbrain-dock"), stateDir } as Ctx;
  // A stored secret that cannot be read is still caught by the shape rules inside the masker.
  const mask = makeMasker(ctx, await maskedSecrets(ctx).catch(() => []));
  for (const path of [serverLogPath(ctx), appLogPath(ctx)]) {
    const lines = tailFile(path, 60);
    boxLogs.push(mask(`--- ${path}\n${lines.length ? lines.join("\n") : "(no log)"}`));
  }
}
