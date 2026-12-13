// Silent first-run detection: what this PC already has. It reads only and asks nothing.

import { listBrains } from "../brains/brains.ts";
import { makeHarnessCtx } from "../commands/harness.ts";
import { gbrainVersionFromCli, inspectBrain } from "../core/brain.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { findBun, findGbrainCli } from "../core/gbrain.ts";
import { getHarness } from "../harness/registry.ts";
import type { HarnessCtx, HarnessId } from "../harness/types.ts";
import { isSetUp } from "./set-up-state.ts";

/** The AI tools the guide offers. */
export const GUIDED_TOOLS: readonly HarnessId[] = ["claude-code", "codex", "omp", "pi"];

export interface ToolState {
  id: HarnessId;
  label: string;
  installed: boolean;
  /** At least one of its profiles has a gbrain connection. */
  connected: boolean;
}

export interface SetupDetection {
  /** True: skip the first-run guide and open the dashboard. */
  setUp: boolean;
  gbrain: { installed: boolean; version: string | null };
  localStore: { initialized: boolean; detail: string };
  teamStores: { id: string; name: string; enabled: boolean; hasKey: boolean; managed: boolean }[];
  tools: ToolState[];
}

async function toolState(hctx: HarnessCtx, id: HarnessId): Promise<ToolState> {
  const module = getHarness(id)!;
  let installed = false;
  let connected = false;
  try {
    const targets = module.detect(hctx);
    installed = targets.length > 0;
    for (const target of targets) if ((await module.status(hctx, target)).connection !== "not_connected") connected = true;
  } catch {
    // One tool's unreadable settings must not hide the rest; it shows as not connected.
    connected = false;
  }
  return { id, label: module.label, installed, connected };
}

export async function detectTools(ctx: Ctx): Promise<ToolState[]> {
  const hctx = await makeHarnessCtx(ctx);
  const tools: ToolState[] = [];
  for (const id of GUIDED_TOOLS) tools.push(await toolState(hctx, id));
  return tools;
}

export async function detectSetup(base: Ctx): Promise<SetupDetection> {
  const ctx = withSavedConfig(base);
  const cli = findGbrainCli(ctx);
  const store = inspectBrain(ctx);
  return {
    setUp: isSetUp(ctx),
    gbrain: { installed: !!cli && !!findBun(ctx), version: cli ? gbrainVersionFromCli(cli) : null },
    localStore: { initialized: store.initialized, detail: store.detail },
    teamStores: listBrains(ctx).map((brain) => ({ id: brain.id, name: brain.name, enabled: brain.enabled, hasKey: brain.hasKey, managed: brain.hasAdminKey })),
    tools: await detectTools(ctx),
  };
}
