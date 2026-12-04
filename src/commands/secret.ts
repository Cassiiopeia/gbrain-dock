// gbrain-dock secret                                     which secrets are stored (never their values)
// gbrain-dock secret set <name> --stdin [--apply]        store a secret read from stdin (api-key, mcp-token, update-token)
// Used to hand gbrain-dock an existing gbrain MCP token (e.g. when another program ran gbrain before) without issuing a new one.

import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { hasSecret, setSecret, type SecretName } from "../core/secrets.ts";
import type { ParsedArgs } from "../cli.ts";

const NAMES: SecretName[] = ["api-key", "mcp-token", "update-token"];

async function readStdin(): Promise<string> {
  return (await new Response(Bun.stdin.stream()).text()).trim();
}

export async function secretCommand(ctx: Ctx, args: ParsedArgs, deps: { stdin?: () => Promise<string> } = {}): Promise<CommandResult> {
  const action = args.positionals[0] ?? "status";
  if (action === "status") return ok("secret", "status", Object.fromEntries(NAMES.map((name) => [name, { stored: hasSecret(ctx, name) }])));
  if (action !== "set") throw new DockError("bad_arguments", `unknown secret action: ${action}`, "gbrain-dock secret [status|set <name> --stdin --apply]");
  const name = args.positionals[1] as SecretName;
  if (!NAMES.includes(name)) throw new DockError("bad_arguments", `secret name is one of ${NAMES.join(", ")}`);
  if (args.flags.stdin !== true) throw new DockError("bad_arguments", "the value is read from stdin only (--stdin), never from the command line");
  if (!ctx.apply) return ok("secret", "plan", { name, replaces: hasSecret(ctx, name) }, { next: `gbrain-dock secret set ${name} --stdin --apply` });
  const value = await (deps.stdin ?? readStdin)();
  if (!value) throw new DockError("bad_request", "stdin was empty");
  await setSecret(ctx, name, value);
  return ok("secret", "applied", { name, stored: true }, { apply: true, next: name === "mcp-token" ? "restart gbrain-dock serve so the maintenance jobs use it" : null });
}
