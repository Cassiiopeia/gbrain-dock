// Gateway call through the lazily built gateway of the run environment.

import type { Env } from "./env.ts";
import type { ChatResult } from "./gateway.ts";

export async function chat(env: Env, model: string, system: string, user: string, timeoutSeconds: number): Promise<ChatResult> {
  return (await env.gateway()).chat(model, system, user, timeoutSeconds);
}
