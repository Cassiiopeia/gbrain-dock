// The MCP client for this PC's gbrain server, built from the stored MCP token and the configured port.

import type { AppConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { getSecret } from "../core/secrets.ts";
import type { FetchLike } from "../serve/probes.ts";
import { makeMcpClient, type McpClient } from "./mcp-client.ts";

/** null when no MCP token is stored (gbrain is not set up yet). */
export async function localMcp(ctx: Ctx, config: AppConfig, fetch?: FetchLike, timeoutMs?: number): Promise<McpClient | null> {
  const token = await getSecret(ctx, "mcp-token");
  if (!token) return null;
  const host = !config.bind || config.bind === "0.0.0.0" ? "127.0.0.1" : config.bind;
  return makeMcpClient({ url: `http://${host}:${config.port}/mcp`, token, fetch, timeoutMs });
}
