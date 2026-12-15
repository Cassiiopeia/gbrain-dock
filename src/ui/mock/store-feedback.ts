// Mock feedback screen for the dev server (--mock): the real draft code over fixed system information, so the preview
// reads like the engine's. Nothing is written or opened.

import { m } from "../../core/i18n.ts";
import { VERSION } from "../../version.ts";
import { GITHUB_REPO } from "../../core/product.ts";
import { senderText, type SentFeedback } from "../../core/contract-feedback.ts";
import { ISSUE_LIST_URL } from "../../feedback/constants.ts";
import { fitForUrl, type DraftParts } from "../../feedback/draft.ts";
import { makeMasker } from "../../logs/mask.ts";
import type { FeedbackViewMethods } from "../types-feedback.ts";

const SYSTEM = {
  lines: [`GBrain-Dock: ${VERSION}`, "gbrain: mock", "Ollama: mock, running", "OS: Windows 11 Pro (x64)", "Connected AI tools: Claude Code 1/1, Codex 1/1"],
  errors: ["2026-12-09 21:14:03 maintenance: embed step failed: model not found (2 times)"],
};
const MASK = makeMasker({ home: "C:\\Users\\me", installDir: "C:\\Users\\me\\AppData\\Local\\gbrain-dock", stateDir: "C:\\Users\\me\\.gbrain-dock" });
const FOLDER = "C:\\Users\\me\\.gbrain-dock\\feedback\\20261210090000000";

export function mockFeedbackMethods(): FeedbackViewMethods {
  const partsOf = (input: Parameters<FeedbackViewMethods["previewFeedback"]>[0]): DraftParts => ({
    input,
    system: input.includeSystem ? SYSTEM : null,
    attachments: [...(input.attachLogs ? [m("feedback-send.logs-note")] : []), ...(input.images ?? []).map((image) => m("feedback-send.image-note", { name: image.name, size: "" }))],
  });
  let nextId = 1;
  const sent: SentFeedback[] = [];
  const target = m("feedback-send.target", { repo: GITHUB_REPO });
  return {
    getFeedbackDefaults: async () => ({ sender: "Alex Kim", listUrl: ISSUE_LIST_URL, canAttachImages: true }),
    getSentFeedback: async () => ({ items: [...sent] }),
    async forgetFeedback(id) {
      const before = sent.length;
      sent.splice(0, sent.length, ...sent.filter((item) => item.id !== id));
      return { removed: sent.length < before };
    },
    async previewFeedback(input) {
      const { draft, isShortened } = fitForUrl(partsOf(input), MASK);
      return { delivery: "browser", ...draft, sender: senderText(input), attachLogs: input.attachLogs, imageNames: (input.images ?? []).map((image) => image.name), isShortened, target };
    },
    async sendFeedback(input) {
      const { draft, url, isShortened } = fitForUrl(partsOf(input), MASK);
      const imagePaths = (input.images ?? []).map((image) => `${FOLDER}\\${image.name}`);
      const zipPath = input.attachLogs ? `${FOLDER}\\logs-mock.zip` : null;
      const hasFiles = imagePaths.length > 0 || zipPath !== null;
      sent.unshift({ id: `mock-${nextId++}`, title: draft.title, sender: senderText(input), sentAt: new Date().toISOString(), url, folder: hasFiles ? FOLDER : null, imagePaths, zipPath });
      return { mode: "browser", url, isBrowserOpened: true, isShortened, folder: hasFiles ? FOLDER : null, imagePaths, zipPath, zipError: null, imagesFailed: [] };
    },
    openFeedbackUrl: async () => ({ opened: true }),
    copyFeedbackImage: async () => ({ copied: true }),
    revealFeedbackPath: async () => ({ opened: true }),
  };
}
