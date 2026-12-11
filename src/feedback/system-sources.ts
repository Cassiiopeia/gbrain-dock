// The engine's answers behind the feedback's system information.

import { harnessCommand } from "../commands/harness.ts";
import type { Ctx } from "../core/context.ts";
import type { OllamaStatus } from "../core/contract.ts";
import type { HarnessSummary, SystemSources } from "./system-info.ts";

interface HarnessStatusData {
  harnesses: { label: string; targets: { connection: string }[] }[];
}

export async function harnessSummaries(ctx: Ctx): Promise<HarnessSummary[]> {
  const result = await harnessCommand(ctx, { action: "status" });
  const data = result.data as HarnessStatusData | undefined;
  return (data?.harnesses ?? []).map((harness) => ({ label: harness.label, found: harness.targets.length, connected: harness.targets.filter((target) => target.connection === "gbrain-dock").length }));
}

export function engineSystemSources(deps: {
  requestCtx: () => Ctx;
  gbrainVersion: () => string | null;
  ollamaStatus: (() => Promise<Pick<OllamaStatus, "version" | "state">>) | null;
}): SystemSources {
  return {
    gbrainVersion: deps.gbrainVersion,
    ollama: async () => (deps.ollamaStatus ? deps.ollamaStatus() : null),
    harnesses: () => harnessSummaries(deps.requestCtx()),
  };
}
