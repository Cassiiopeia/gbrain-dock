// Onboarding step: a bun runtime for gbrain (release zip, else the runtime inside gbrain-dock.exe).

import { errorMessage } from "../../core/errors.ts";
import { findBun } from "../../core/gbrain.ts";
import { BUN_MANUAL, installBun } from "../../core/runtime-install.ts";
import type { OnboardingStep } from "../types.ts";

export const bunStep: OnboardingStep = {
  id: "bun",
  label: "bun 런타임",
  async check(ctx) {
    const bun = findBun(ctx);
    return bun ? { ok: true, detail: `준비됨: ${bun}` } : { ok: false, detail: "bun 런타임을 찾을 수 없습니다" };
  },
  async install(ctx, opts = {}) {
    try {
      const result = await installBun(ctx, { onProgress: opts.onProgress });
      return { ok: true, detail: `설치 완료: ${result.bun} (${result.via}${result.note ? `; ${result.note}` : ""})` };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `설치하지 못했습니다: ${errorMessage(e)}` };
    }
  },
  manual: BUN_MANUAL,
};
