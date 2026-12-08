import { apiFetch, closeModal, esc, openModal, renderCurrentView, runAction, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

const CONNECTION_META = {
  dock: { label: t("harness.01"), cls: "pill-ok" },
  not_connected: { label: t("harness.02"), cls: "pill-muted" },
  user: { label: t("harness.03"), cls: "pill-info" },
  modified: { label: t("harness.04"), cls: "pill-warn" },
  official: { label: t("harness.05"), cls: "pill-info" },
  mixed: { label: t("harness.06"), cls: "pill-warn" },
};

const VERIFICATION_LABEL = {
  verified: t("harness.07"),
  mcp_only: t("harness.08"),
  unverified: t("harness.09"),
};

const OP_LABEL = {
  file_write: t("harness.10"),
  file_remove: t("harness.11"),
  json_set: t("harness.12"),
  json_remove: t("harness.13"),
  block_upsert: t("harness.14"),
  block_remove: t("harness.15"),
  run: t("harness.16"),
  skip: t("harness.17"),
};

function renderStepDiff(step) {
  let cls = "mod";
  let badge = OP_LABEL[step.op] ?? step.op;
  if (step.op === "file_write" || step.op === "json_set" || step.op === "block_upsert") {
    cls = "add";
  } else if (step.op === "file_remove" || step.op === "json_remove" || step.op === "block_remove") {
    cls = "rem";
  } else if (step.op === "skip") {
    cls = "skip";
  }

  let detail = "";
  if (step.op === "file_write") detail = `${step.bytes ?? "?"} bytes${step.sha256 ? `, sha256 ${step.sha256.slice(0, 12)}…` : ""}`;
  else if (step.op === "json_set") detail = `${step.pointer.join(".")} = ${JSON.stringify(step.value, null, 2)}`;
  else if (step.op === "block_upsert") detail = `${t("harness.18", { id: step.id, lines: step.lines ?? "?" })}`;
  else if (step.op === "run") detail = (step.argv ?? []).join(" ");
  else if (step.op === "skip") detail = `${t("harness.19")}${step.reason}`;

  return `
    <div class="diff-step">
      <div class="between">
        <div class="row">
          <span class="diff-op ${cls}">${esc(badge)}</span>
          <strong>${esc(step.summary)}</strong>
        </div>
        ${step.path ? `<span class="muted mono">${esc(step.path)}</span>` : ""}
      </div>
      ${detail ? `<pre class="code-block">${esc(detail)}</pre>` : ""}
    </div>
  `;
}

function planWarningsHtml(plan) {
  return plan.warnings?.length
    ? `<div class="card" style="border-color:var(--warn);background:var(--warn-soft);padding:10px 12px;">
          ${plan.warnings.map((warning) => `<div>⚠ ${esc(warning)}</div>`).join("")}
        </div>`
    : "";
}

async function openHarnessPlanModal(harness, targetId, operation) {
  try {
    const plan = await apiFetch("/api/harnesses/plan", {
      method: "POST",
      body: JSON.stringify({ harness, targetId, operation }),
    });

    const opLabel = operation === "install" ? t("harness.20") : t("harness.21");
    openModal({
      title: `${t("harness.22", { label: plan.target.label, opLabel })}`,
      bodyHtml: `
        <div class="muted">${t("harness.23")}</div>
        ${planWarningsHtml(plan)}
        <div class="diff-list">
          ${plan.steps.map(renderStepDiff).join("")}
        </div>
      `,
      footerButtons: [
        { label: t("harness.24"), cls: "btn-ghost", onClick: closeModal },
        {
          label: `${opLabel} ${t("harness.25")}`,
          cls: operation === "remove" ? "btn-danger" : "btn-primary",
          onClick: () =>
            runAction("/api/harnesses/apply", {
              body: JSON.stringify({ harness, targetId, operation, confirmed: true }),
              onSuccess: closeModal,
              successMessage: (result) => `${plan.target.label}${t("harness.26", { appliedSteps: result.appliedSteps })}`,
            }),
        },
      ],
    });
  } catch (error) {
    // Plan request failed: report it and leave the modal closed.
    showToast(error.message, "err");
  }
}

function harnessToggleHtml(item) {
  const harnessId = esc(item.target.harness);
  const targetId = esc(item.target.id);
  const previewOp = item.enabled ? "remove" : "install";
  return `
                      <label class="switch" title="${item.enabled ? t("harness.38") : t("harness.39")}">
                        <input class="harness-toggle" type="checkbox" data-h="${harnessId}" data-id="${targetId}" ${item.enabled ? "checked" : ""}>
                      </label>
                      <button class="btn btn-sm harness-act" data-h="${harnessId}" data-id="${targetId}" data-op="${previewOp}">${t("harness.27")}</button>`;
}

function harnessStateHtml(item) {
  const meta = CONNECTION_META[item.connection] ?? CONNECTION_META.not_connected;
  const extra = [
    item.optedOut ? `<span class="pill pill-muted">${t("harness.28")}</span>` : "",
    item.isNew ? `<span class="pill pill-info">${t("harness.29")}</span>` : "",
  ].join(" ");
  return `<span class="pill ${meta.cls}">${esc(meta.label)}</span> ${extra}`;
}

function bindHarnessToggles(root) {
  root.querySelectorAll(".harness-toggle").forEach((input) => {
    input.addEventListener("change", async () => {
      const operation = input.checked ? "install" : "remove";
      input.disabled = true;
      try {
        const result = await apiFetch("/api/harnesses/apply", {
          method: "POST",
          body: JSON.stringify({ harness: input.dataset.h, targetId: input.dataset.id, operation, confirmed: true }),
        });
        showToast(`${result.item.target.label}: ${input.checked ? t("harness.40") : t("harness.41")} ${t("harness.30", { appliedSteps: result.appliedSteps })}`);
      } catch (error) {
        showToast(error.message, "err");
      }
      await renderCurrentView();
    });
  });
  root.querySelectorAll(".harness-act").forEach((button) => {
    button.addEventListener("click", () =>
      withBusy(button, () => openHarnessPlanModal(button.dataset.h, button.dataset.id, button.dataset.op)),
    );
  });
}

export async function renderHarnesses(root) {
  const items = await apiFetch("/api/harnesses");

  root.innerHTML = `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("harness.31")}</div>
          <div class="muted">${t("harness.32")}</div>
        </div>
      </div>
    </div>

    <div class="card table-wrap" style="padding:0;">
      <table class="table">
        <thead>
          <tr>
            <th>${t("harness.33")}</th>
            <th>${t("harness.34")}</th>
            <th>${t("harness.35")}</th>
            <th>${t("harness.36")}</th>
            <th>${t("harness.37")}</th>
          </tr>
        </thead>
        <tbody>
          ${
            items.length
              ? items
                  .map((item) => {
                    return `
                <tr>
                  <td>
                    <strong>${esc(item.target.label)}</strong>
                    ${item.notes?.length ? `<div class="muted" style="margin-top:3px;">${esc(item.notes[0])}</div>` : ""}
                  </td>
                  <td class="mono muted">${esc(item.target.root)}</td>
                  <td>${harnessStateHtml(item)}</td>
                  <td><span class="pill pill-muted">${esc(VERIFICATION_LABEL[item.verification] ?? item.verification)}</span></td>
                  <td>
                    <div class="row" style="flex-wrap:nowrap;">
                      ${harnessToggleHtml(item)}
                    </div>
                  </td>
                </tr>`;
                  })
                  .join("")
              : `<tr><td colspan="5" class="muted">${t("harness.42")}</td></tr>`
          }
        </tbody>
      </table>
    </div>
  `;

  bindHarnessToggles(root);
}
