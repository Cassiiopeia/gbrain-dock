import { apiFetch, closeModal, esc, openModal, productName, renderCurrentView, runAction, showToast, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { skelTable, slot } from "../loader.js";

const CONNECTION_META = {
  managed: { label: t("harness.connManaged"), cls: "pill-ok" },
  not_connected: { label: t("harness.connNone"), cls: "pill-muted" },
  user: { label: t("harness.connUser"), cls: "pill-info" },
  modified: { label: t("harness.connModified"), cls: "pill-warn" },
  official: { label: t("harness.connOfficial"), cls: "pill-info" },
  mixed: { label: t("harness.connMixed"), cls: "pill-warn" },
};

const VERIFICATION_LABEL = {
  verified: t("harness.verVerified"),
  mcp_only: t("harness.verMcpOnly"),
  unverified: t("harness.verUnverified"),
};

const OP_LABEL = {
  file_write: t("harness.opFileWrite"),
  file_remove: t("harness.opFileRemove"),
  json_set: t("harness.opJsonSet"),
  json_remove: t("harness.opJsonRemove"),
  block_upsert: t("harness.opBlockUpsert"),
  block_remove: t("harness.opBlockRemove"),
  run: t("harness.opRun"),
  skip: t("harness.opSkip"),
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
  else if (step.op === "block_upsert") detail = t("harness.blockLines", { id: step.id, lines: step.lines ?? "?" });
  else if (step.op === "run") detail = (step.argv ?? []).join(" ");
  else if (step.op === "skip") detail = t("harness.skipReason", { reason: step.reason });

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
          ${plan.warnings.map((warning) => `<div class="row">${icon("statusWarn")}<span>${esc(warning)}</span></div>`).join("")}
        </div>`
    : "";
}

async function openHarnessPlanModal(harness, targetId, operation) {
  try {
    const plan = await apiFetch("/api/harnesses/plan", {
      method: "POST",
      body: JSON.stringify({ harness, targetId, operation }),
    });

    const opLabel = operation === "install" ? t("harness.opApply") : t("harness.opDisconnect");
    openModal({
      title: t("harness.planTitle", { target: plan.target.label, op: opLabel }),
      bodyHtml: `
        <div class="muted">${t("harness.planIntro")}</div>
        ${planWarningsHtml(plan)}
        <div class="diff-list">
          ${plan.steps.map(renderStepDiff).join("")}
        </div>
      `,
      footerButtons: [
        { label: t("harness.cancel"), cls: "btn-ghost", onClick: closeModal },
        {
          label: t("harness.confirmRun", { op: opLabel }),
          cls: operation === "remove" ? "btn-danger" : "btn-primary",
          onClick: () =>
            runAction("/api/harnesses/apply", {
              body: JSON.stringify({ harness, targetId, operation, confirmed: true }),
              onSuccess: closeModal,
              successMessage: (result) => t("harness.appliedToast", { target: plan.target.label, count: result.appliedSteps }),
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
  return `
                      <label class="switch" title="${esc(item.enabled ? t("harness.toggleOffTitle", { product: productName() }) : t("harness.toggleOnTitle"))}">
                        <input class="harness-toggle" aria-label="${esc(t("harness.colConnection"))} · ${esc(item.target.label)}" type="checkbox" data-h="${harnessId}" data-id="${targetId}" ${item.enabled ? "checked" : ""}>
                      </label>`;
}

/** The tool's own gbrain entry leads to another brain than gbrain-dock's: which one, and how to switch. */
function otherBrainHtml(other) {
  const text = other.kind === "program"
    ? t("harness.otherBrainProgram", { command: other.command, dockPort: other.dockPort })
    : other.host === "127.0.0.1" || other.host === "localhost"
      ? t("harness.otherBrainLocal", { port: other.port ?? "?", dockPort: other.dockPort })
      : t("harness.otherBrainRemote", { address: other.port ? `${other.host}:${other.port}` : other.host, dockPort: other.dockPort });
  return `
    <div class="row" style="margin-top:6px;align-items:flex-start;">${icon("statusWarn")}<div>
      <div>${esc(text)}</div>
      <div class="muted">${esc(t("harness.otherBrainFix", { path: other.path }))}</div>
    </div></div>`;
}

/** The main line under the profile name: whether the connection format was verified, and a notice when the tool uses another brain. */
function harnessSummaryHtml(item) {
  return `<div class="muted" style="margin-top:3px;">${esc(VERIFICATION_LABEL[item.verification] ?? item.verification)}</div>${item.otherBrain ? otherBrainHtml(item.otherBrain) : ""}`;
}

/** Collapsed details: the engine's notes and the list of changes a switch would make. */
function harnessDetailsHtml(item) {
  const op = item.enabled ? "remove" : "install";
  const notes = (item.notes ?? []).map((note) => `<li>${esc(note)}</li>`).join("");
  return `
    <details class="harness-more">
      <summary class="muted">${t("harness.details")}</summary>
      ${notes ? `<ul class="muted harness-notes">${notes}</ul>` : ""}
      <button class="btn btn-ghost btn-xs harness-act" type="button" data-h="${esc(item.target.harness)}" data-id="${esc(item.target.id)}" data-op="${op}">${item.enabled ? t("harness.previewOff") : t("harness.previewOn")}</button>
    </details>`;
}

function harnessStateHtml(item) {
  const meta = CONNECTION_META[item.connection] ?? CONNECTION_META.not_connected;
  const extra = [
    item.optedOut ? `<span class="pill pill-muted">${t("harness.userOff")}</span>` : "",
    item.isNew ? `<span class="pill pill-info">${t("harness.newProfile")}</span>` : "",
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
        showToast(t("harness.toggleResult", {
          target: result.item.target.label,
          state: input.checked ? t("harness.stateConnected") : t("harness.stateDisconnected"),
          count: result.appliedSteps,
        }));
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

export function harnessTableHtml(items) {
  return `
    <div class="card table-wrap" style="padding:0;">
      <table class="table">
        <thead>
          <tr>
            <th>${t("harness.colProfile")}</th>
            <th>${t("harness.colPath")}</th>
            <th>${t("harness.colState")}</th>
            <th>${t("harness.colConnection")}</th>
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
                    ${harnessSummaryHtml(item)}
                    ${harnessDetailsHtml(item)}
                  </td>
                  <td class="mono muted">${esc(item.target.root)}</td>
                  <td>${harnessStateHtml(item)}</td>
                  <td>
                    <div class="row" style="flex-wrap:nowrap;">
                      ${harnessToggleHtml(item)}
                    </div>
                  </td>
                </tr>`;
                  })
                  .join("")
              : `<tr><td colspan="4" class="muted">${t("harness.noProfiles")}</td></tr>`
          }
        </tbody>
      </table>
    </div>`;
}

export async function renderHarnesses(root, ctx) {
  ctx.frame(`
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("harness.pageTitle")}</div>
          <div class="muted">${t("harness.pageDesc", { product: productName() })}</div>
        </div>
      </div>
    </div>
    ${slot("harness-table", skelTable(4))}
  `);

  await ctx.card(root.querySelector("#harness-table"), {
    key: "harnesses:list",
    label: t("harness.cardLabel"),
    load: (signal) => apiFetch("/api/harnesses", { signal }),
    render: (items, element) => {
      element.innerHTML = harnessTableHtml(items);
      bindHarnessToggles(root);
    },
  });
}
