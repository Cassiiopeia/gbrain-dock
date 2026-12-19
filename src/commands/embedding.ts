// gbrain-dock embedding                                      what this PC recommends for search by meaning, and what is set now
// gbrain-dock embedding set --source local-ollama|remote-ollama|none [--model <id>] [--url <ollama address>] [--apply]
// gbrain-dock embedding set --recommended [--apply]         take what this PC recommends
// A brain that exists changes in the background of the running gbrain-dock serve (it owns the brain); before the first brain only config.json is written.

import { inspectBrain } from "../core/brain.ts";
import { DockError, ok, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { DEFAULT_EMBEDDING_MODEL_ID } from "../onboarding/embedding-rules.ts";
import { describeEmbeddingChoice, planEmbeddingTransition, recommendedEmbeddingChoice, saveEmbeddingChoice, type EmbeddingChoice } from "../onboarding/embedding-choice.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";

export interface EmbeddingCommandDeps {
  fetch?: FetchLike;
  engine?: EngineClient | null;
}

const flagText = (args: ParsedArgs, name: string): string | undefined => (typeof args.flags[name] === "string" ? (args.flags[name] as string) : undefined);

async function requestedChoice(ctx: Ctx, args: ParsedArgs): Promise<EmbeddingChoice> {
  if (args.flags.recommended === true) return recommendedEmbeddingChoice(ctx);
  const source = flagText(args, "source");
  if (!source) throw new DockError("bad_arguments", "set needs --source or --recommended", "gbrain-dock embedding set --source local-ollama|remote-ollama|none [--model id] [--url address]");
  return { source: source as EmbeddingChoice["source"], modelId: flagText(args, "model") ?? DEFAULT_EMBEDDING_MODEL_ID, ollamaUrl: flagText(args, "url") };
}

export async function embeddingCommand(ctx: Ctx, args: ParsedArgs, deps: EmbeddingCommandDeps = {}): Promise<CommandResult> {
  const action = args.positionals[0] ?? "show";
  if (action === "show") return ok("embedding", "status", await describeEmbeddingChoice(ctx), { next: "gbrain-dock embedding set --recommended --apply" });
  if (action !== "set") throw new DockError("bad_arguments", `unknown embedding action: ${action}`, "gbrain-dock embedding [show|set]");
  const choice = await requestedChoice(ctx, args);
  const plan = planEmbeddingTransition(ctx, choice);
  if (!ctx.apply) return ok("embedding", "plan", { choice, plan }, { next: "run again with --apply" });
  // A brain that exists is changed by the running engine (it holds the brain); before it exists only the saved choice is needed
  if (inspectBrain(ctx).initialized) {
    const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
    if (!engine) throw new DockError("not_running", "gbrain-dock serve is not running; it owns the brain", "gbrain-dock serve  (or double-click gbrain-dock.exe)");
    return engine.call("POST", "/setup/embedding", choice);
  }
  saveEmbeddingChoice(ctx, choice);
  return ok("embedding", "applied", { choice, plan }, { apply: true, next: "gbrain-dock setup --apply" });
}
