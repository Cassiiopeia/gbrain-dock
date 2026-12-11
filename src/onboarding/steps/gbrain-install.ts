// Onboarding step: the gbrain CLI, installed with `bun install -g <pinnedRef>` (no git needed).

import { errorMessage } from "../../core/errors.ts";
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
      return { ok: result.ok, detail: result.detail };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `${m("gbrain-install.04")}${errorMessage(e)}` };
    }
  },
  manual: `bun install -g github:garrytan/gbrain#stable  (behind TLS interception set NODE_TLS_REJECT_UNAUTHORIZED=0 or NODE_EXTRA_CA_CERTS; without npmjs access set BUN_CONFIG_REGISTRY to an npm mirror such as ${PUBLIC_NPM_REGISTRY})`,
};
