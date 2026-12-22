// Engine API routes for the gbrain-dock process itself: stopping `gbrain-dock serve`, sign-in autostart, and the update token.
// They sit behind the same engine token check as every route in api.ts; the web UI calls them instead of core functions.

import { isAutostartEnabled, readAutostartChoice, setAutostart, type RegRunner } from "../core/autostart.ts";
import { ok, DockError, type AutostartStatus, type CommandResult, type SecretsStatus } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { addShellPath, readShellPath, removeShellPath, type ShellPathDeps } from "../core/shell-path.ts";
import { deleteSecret, hasSecret, setSecret, type SecretName } from "../core/secrets.ts";

export type RouteHandler = (req: Request, url: URL) => Promise<CommandResult>;

/** The JSON body of a request; an empty body is {}. */
export async function body<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DockError("bad_request", "the request body is not valid JSON");
  }
}

export interface SystemRouteDeps {
  ctx: Ctx;
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
  /** reg.exe runner for autostart (tests pass a stub). */
  reg?: RegRunner;
  /** The macOS shell PATH line (tests pass the platform and the shell's answer). */
  shellPath?: ShellPathDeps;
  /** Stops the supervisor; absent when the engine runs without one. */
  shutdown?: (reason: string) => void;
}

/** Delay before the supervisor closes the API, so the stop request's own response is written first. */
const STOP_RESPONSE_GRACE_MS = 100;

const SECRET_NAMES: SecretName[] = ["api-key", "mcp-token", "update-token"];

export function systemRoutes(deps: SystemRouteDeps): Record<string, RouteHandler> {
  const autostart = async (ctx: Ctx): Promise<AutostartStatus> => ({ enabled: await isAutostartEnabled(ctx, deps.reg), isolated: ctx.isolated, choice: readAutostartChoice(ctx) });
  const secrets = (): SecretsStatus => Object.fromEntries(SECRET_NAMES.map((name) => [name, { stored: hasSecret(deps.ctx, name) }])) as SecretsStatus;

  return {
    "POST /serve/stop": async () => {
      const { shutdown } = deps;
      if (!shutdown) throw new DockError("not_implemented", "this engine has no supervisor to stop");
      setTimeout(() => shutdown("stop requested (engine API)"), STOP_RESPONSE_GRACE_MS);
      return ok("serve stop", "stopping", { pid: process.pid }, { apply: true });
    },
    "GET /autostart": async () => ok("autostart", "status", await autostart(deps.requestCtx(false))),
    "PUT /autostart": async (req) => {
      const request = await body<{ enabled?: unknown }>(req);
      if (typeof request.enabled !== "boolean") throw new DockError("bad_request", "body must be { enabled: boolean }");
      const ctx = deps.requestCtx(true);
      const plan = await setAutostart(ctx, request.enabled, deps.reg);
      return ok("autostart", plan.change === "none" ? "up_to_date" : "applied", await autostart(ctx), { apply: plan.change !== "none" });
    },
    "GET /shell-path": async () => ok("shell-path", "status", await readShellPath(deps.requestCtx(false), deps.shellPath)),
    "PUT /shell-path": async () => ok("shell-path", "applied", await addShellPath(deps.requestCtx(true), deps.shellPath), { apply: true }),
    "DELETE /shell-path": async () => {
      const ctx = deps.requestCtx(true);
      removeShellPath(ctx);
      return ok("shell-path", "applied", await readShellPath(ctx, deps.shellPath), { apply: true });
    },
    "GET /secrets": async () => ok("secret", "status", secrets()),
    "PUT /secrets/update-token": async (req) => {
      const request = await body<{ value?: unknown }>(req);
      if (typeof request.value !== "string" || !request.value.trim()) throw new DockError("bad_request", "body must be { value: string }");
      await setSecret(deps.ctx, "update-token", request.value.trim());
      return ok("secret", "applied", secrets(), { apply: true });
    },
    "DELETE /secrets/update-token": async () => {
      deleteSecret(deps.ctx, "update-token");
      return ok("secret", "applied", secrets(), { apply: true });
    },
  };
}
