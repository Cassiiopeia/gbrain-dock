// Onboarding step: the gbrain CLI, installed with `bun install -g <pinnedRef>` (no git needed).

import { errorMessage } from "../../core/errors.ts";
import { findBun, findGbrainCli } from "../../core/gbrain.ts";
import { installGbrainPackage } from "../../core/runtime-install.ts";
import type { OnboardingStep } from "../types.ts";

export const gbrainInstallStep: OnboardingStep = {
  id: "gbrain-install",
  label: "gbrain",
  async check(ctx) {
    const cli = findGbrainCli(ctx);
    return cli ? { ok: true, detail: `설치됨: ${cli}` } : { ok: false, detail: "gbrain이 설치되어 있지 않습니다" };
  },
  async install(ctx, opts = {}) {
    const bun = findBun(ctx);
    if (!bun) return { ok: false, detail: "bun 런타임이 없어 설치할 수 없습니다 (bun 런타임 단계를 먼저 실행하세요)" };
    try {
      const result = await installGbrainPackage(ctx, bun, { onProgress: opts.onProgress });
      return { ok: result.ok, detail: result.detail };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `설치하지 못했습니다: ${errorMessage(e)}` };
    }
  },
  manual: "bun install -g github:garrytan/gbrain#stable  (behind TLS interception set NODE_TLS_REJECT_UNAUTHORIZED=0 or NODE_EXTRA_CA_CERTS; without npmjs access set BUN_CONFIG_REGISTRY to an npm mirror)",
};
