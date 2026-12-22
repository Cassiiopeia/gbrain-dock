// Is the Claude Code subscription usable on this computer: the claude binary is found and `claude auth status` says signed in.
import type { Ctx } from "./context.ts";
import { spawnHidden } from "./hidden-process.ts";

const AUTH_STATUS_TIMEOUT_MS = 8_000;

export async function isClaudeSignedIn(ctx: Ctx): Promise<boolean> {
  const pathKey = Object.keys(ctx.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const bin = ctx.config.ai.claudeBin || Bun.which("claude", { PATH: ctx.env[pathKey] ?? "" });
  if (!bin) return false;
  try {
    const child = spawnHidden([bin, "auth", "status"], { env: ctx.env as Record<string, string>, stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => child.kill(), AUTH_STATUS_TIMEOUT_MS);
    const output = await new Response(child.stdout as ReadableStream).text();
    clearTimeout(timer);
    return JSON.parse(output).loggedIn === true;
  } catch {
    // Not runnable or no JSON (an old claude without `auth status`): not offered.
    return false;
  }
}
