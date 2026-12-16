// Mock of the one-time notice about AI tools an older version connected without asking.

import type { EngineAdapter, HarnessItem, LegacyNoticeView } from "../types.ts";

/** Pending on a normal start (three tools to show), nothing on a fresh install. */
function seed(isFirstRun: boolean): LegacyNoticeView {
  if (isFirstRun) return { isPending: false, connections: [] };
  return { isPending: true, connections: [{ harness: "claude-code", target: "default", label: "Claude Code" }, { harness: "codex", target: "default", label: "Codex" }, { harness: "omp", target: "default", label: "Oh My Pi" }] };
}

export function mockLegacyNoticeMethods(harnesses: HarnessItem[], isFirstRun: boolean): Pick<EngineAdapter, "getLegacyNotice" | "answerLegacyNotice"> {
  let notice = seed(isFirstRun);
  return {
    async getLegacyNotice() {
      return structuredClone(notice);
    },
    async answerLegacyNotice(req) {
      // Disconnected tools stay off; the notice never comes back
      for (const wanted of req.disconnect) {
        const harnessItem = harnesses.find((candidate) => candidate.target.harness === wanted.harness && candidate.target.id === wanted.target);
        if (harnessItem) Object.assign(harnessItem, { connection: "not_connected", enabled: false, optedOut: true, isNew: false });
      }
      notice = { isPending: false, connections: [] };
      return { failed: [] };
    },
  };
}
