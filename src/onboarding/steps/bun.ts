// Onboarding step: a bun runtime for gbrain (release zip, else the runtime inside gbrain-dock.exe).

import { errorMessage } from "../../core/errors.ts";
import { findBun } from "../../core/gbrain.ts";
import { BUN_MANUAL, installBun } from "../../core/runtime-install.ts";
import type { OnboardingStep } from "../types.ts";
import { m } from "../../core/i18n.ts";

export const bunStep: OnboardingStep = {
  id: "bun",
  get label() {
    return m("bun.01");
  },
  async check(ctx) {
    const bun = findBun(ctx);
    return bun ? { ok: true, detail: `${m("bun.02")}${bun}` } : { ok: false, detail: m("bun.03") };
  },
  async install(ctx, opts = {}) {
    try {
      const result = await installBun(ctx, { onProgress: opts.onProgress, log: opts.log });
      return { ok: true, detail: `${m("bun.04", { bun: result.bun })}${result.via}${result.note ? `; ${result.note}` : ""})` };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `${m("bun.05")}${errorMessage(e)}` };
    }
  },
  manual: BUN_MANUAL,
};
