// Shows the last two first-run steps (3 docs, 4 sessions) below the install checklist, one at a time.
// The step dots at the top (1 install, 2 docs, 3 sessions) show the current position even before install. No key step: setup is keyless.

import { icon } from "../icons.js";
import { esc, firstRunStep, setFirstRunStep } from "../core.js";
import { t } from "../i18n.js";
import { mountDocsStep } from "./first-run-docs.js";
import { mountSessionsStep } from "./first-run-sessions.js";

const DOTS = [t("firstRun.dotInstall"), t("firstRun.dotDocs"), t("firstRun.dotSessions")];

/** Index of the current step (0-based): 0 until install is done, then the remaining steps. */
function currentIndex({ installed }) {
  if (!installed) return 0;
  return firstRunStep() === "sessions" ? 2 : 1;
}

export function stepDotsHtml(state) {
  const current = currentIndex(state);
  const items = DOTS.map((label, index) => {
    const mark = index < current ? "is-done" : index === current ? "is-current" : "";
    return `<li class="step-dot ${mark}" ${index === current ? 'aria-current="step"' : ""}><span class="step-num">${index < current ? icon("check", { size: "small" }) : index + 1}</span><span>${esc(label)}</span></li>`;
  });
  return `<ol class="step-dots" aria-label="${esc(t("firstRun.stepsAria"))}">${items.join("")}</ol>`;
}

/** Renders the remaining steps into `host`. Calls `onStep` when the step changes (the caller redraws the dots). */
export function mountFinish(host, { onStep }) {
  const step = firstRunStep();
  if (step === "docs") {
    mountDocsStep(host, {
      next: () => {
        setFirstRunStep("sessions");
        onStep();
        mountFinish(host, { onStep });
      },
    });
  } else if (step === "sessions") {
    mountSessionsStep(host, {
      finish: () => {
        setFirstRunStep(null);
        onStep();
        document.getElementById("quick-refresh")?.click();
      },
    });
  } else {
    host.innerHTML = "";
  }
}
