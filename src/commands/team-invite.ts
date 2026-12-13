// gbrain-dock team invite create --id <id> --person <name> --out <file> [--read a;b] [--write project] [--apply]
// gbrain-dock team invite accept --file <file> | --stdin [--device <name>] [--apply]
// The access key goes into the invite file only: it is never printed.

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { acceptInvite, cancelInvite, createInvite, parseInvite } from "../brains/invite.ts";
import type { ParsedArgs } from "../cli.ts";
import type { Ctx } from "../core/context.ts";
import { DockError, ok, type CommandResult } from "../core/contract.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import type { FetchLike } from "../serve/probes.ts";

async function inviteText(args: ParsedArgs): Promise<string> {
  if (args.flags.stdin === true) return Bun.stdin.text();
  const file = typeof args.flags.file === "string" ? args.flags.file : "";
  if (!file) throw new DockError("bad_arguments", "give the invite with --file <file> or --stdin");
  if (!existsSync(file) || !statSync(file).isFile()) throw new DockError("not_found", `no file at ${file}`);
  return readFileSync(file, "utf8");
}

export async function teamInviteCommand(ctx: Ctx, args: ParsedArgs, deps: { fetch?: FetchLike } = {}): Promise<CommandResult> {
  const step = args.positionals[1];
  const flag = (name: string) => (typeof args.flags[name] === "string" ? (args.flags[name] as string) : "");
  if (step === "accept") {
    const text = await inviteText(args);
    const device = flag("device");
    if (!ctx.apply) {
      const { name, url } = parseInvite(text);
      return ok("team", "plan", { name, url }, { next: "run the same command with --apply to join" });
    }
    return ok("team", "applied", await acceptInvite(ctx, text, { device, fetch: deps.fetch }), { apply: true });
  }
  if (step !== "create" || !flag("id") || !flag("out")) throw new DockError("bad_arguments", "team invite create --id <id> --person <name> --out <file>, or team invite accept --file <file>");
  const out = resolve(flag("out"));
  // Checked before a key is issued: an existing file is not overwritten.
  if (existsSync(out)) throw new DockError("bad_request", m("invite.outExists", { path: out }));
  const request = { person: flag("person"), read: flag("read").split(/[;,]/).filter(Boolean), write: flag("write") || null };
  if (!ctx.apply) return ok("team", "plan", { id: flag("id"), out, ...request }, { next: "run the same command with --apply to issue the key and write the file" });
  const invite = await createInvite(ctx, flag("id"), request, deps.fetch);
  try {
    writeTextAtomic(out, invite.text, { private: true });
  } catch (error) {
    // A key nobody received must not stay valid.
    await cancelInvite(ctx, flag("id"), invite.keyId, deps.fetch);
    throw error;
  }
  return ok("team", "applied", { keyId: invite.keyId, file: out, notice: invite.notice }, { apply: true });
}
