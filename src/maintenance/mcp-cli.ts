// Reading a gbrain that is used as it is goes through its CLI: no token, no second server, and a running server of the user's answers the call.

import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { existingGbrainJobPolicy, existingGbrainServerHold } from "../onboarding/existing-gbrain-hold.ts";
import type { McpClient } from "./mcp-client.ts";

const READ_TOOLS = new Set(["query", "search_exact", "list_pages", "get_page", "recall", "get_stats"]);
const TIMEOUT_MS = 30_000;

/** The user chose "use as is" and gbrain-dock's own server stays off. */
export const isReadThroughCli = (ctx: Ctx): boolean => existingGbrainJobPolicy(ctx).choice === "use-as-is" && existingGbrainServerHold(ctx) !== null;

export function makeCliReader(gbrain: GbrainRunner): McpClient {
  const refuse = () => Promise.reject(new DockError("gbrain_not_managed", "this gbrain is used as it is; gbrain-dock only reads it"));
  return {
    isCli: true,
    async callTool(name, args, opts = {}) {
      if (!READ_TOOLS.has(name)) return refuse();
      const run = await gbrain.run(["call", name, JSON.stringify(args)], { timeoutMs: TIMEOUT_MS });
      if (run.exitCode === 0 && run.json !== null) return run.json;
      if (opts.missingOk && (run.json as { code?: unknown } | null)?.code === "page_not_found") return null;
      throw new Error(`gbrain ${name} exited ${run.exitCode}: ${(run.stderr || run.stdout).trim().split("\n")[0] ?? ""}`);
    },
    getPage: refuse,
    putPage: refuse,
    deletePage: refuse,
  };
}
