// Onboarding step: the gbrain CLI, installed with `bun install -g <pinnedRef>` (no git needed).

import { saidMessage } from "../../core/said.ts";
import { findBun, findGbrainCli } from "../../core/gbrain.ts";
import { PUBLIC_NPM_REGISTRY } from "../../core/endpoints.ts";
import { installGbrainPackage } from "../../core/runtime-install.ts";
import type { OnboardingStep } from "../types.ts";
import { m } from "../../core/i18n.ts";

export const gbrainInstallStep: OnboardingStep = {
  id: "gbrain-install",
  label: "gbrain",
  async check(ctx) {
    const cli = findGbrainCli(ctx);
    return cli ? { ok: true, detail: `${m("gbrain-install.01")}${cli}` } : { ok: false, detail: m("gbrain-install.02") };
  },
  async install(ctx, opts = {}) {
    const bun = findBun(ctx);
    if (!bun) return { ok: false, detail: m("gbrain-install.03") };
    try {
      const result = await installGbrainPackage(ctx, bun, { onProgress: opts.onProgress, log: opts.log });
      return { ok: result.ok, detail: result.said ?? result.detail };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `${m("gbrain-install.04")}${saidMessage(e)}` };
    }
  },
  manual: () => m("manual.gbrain", { registry: PUBLIC_NPM_REGISTRY }),
};
