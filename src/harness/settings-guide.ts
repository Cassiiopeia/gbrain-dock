// The opt-in "how to change settings" block in the instruction files of Claude Code, Codex and Antigravity
// (config.agentGuide.settings). Their brain-first block is gbrain's own, so this is a separate gbrain-dock block;
// omp and pi already say the same in their rules template.

import { findBlock } from "../core/blocks.ts";
import { uiUrl } from "../core/endpoints.ts";
import { uiUrl } from "../core/endpoints.ts";
import { readText } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { m } from "../core/i18n.ts";
import { CLI_NAME, PRODUCT_NAME } from "../core/product.ts";
import { findBlockItem } from "./receipt-items.ts";
import { readReceipt } from "./receipts.ts";
import type { HarnessCtx, Step, Target } from "./types.ts";

export const SETTINGS_BLOCK_ID = "dock-settings";
const ITEM = "settings_guide";

function settingsGuideBody(ctx: HarnessCtx): string {
  return m("settings-guide.body", { product: PRODUCT_NAME, cli: CLI_NAME, ui: uiUrl(ctx.config.uiPort) }, ctx.config.language);
}

/** Write the block when the option is on; take back the one gbrain-dock wrote when it is off; otherwise nothing. */
export function settingsGuideSteps(ctx: HarnessCtx, target: Target, path: string): Step[] {
  if (ctx.config.agentGuide.settings) {
    return [{ op: "block_upsert", path, id: SETTINGS_BLOCK_ID, style: "html", body: settingsGuideBody(ctx), item: ITEM, summary: "how to change gbrain-dock settings" }];
  }
  const isWritten = !!findBlockItem(readReceipt(ctx.stateDir, target.harness, target.root), path, SETTINGS_BLOCK_ID) && findBlock(readText(path) ?? "", SETTINGS_BLOCK_ID, "html") !== null;
  return isWritten ? [{ op: "block_remove", path, id: SETTINGS_BLOCK_ID, style: "html", item: ITEM, summary: "remove the settings section" }] : [];
}
