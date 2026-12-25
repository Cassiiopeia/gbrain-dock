import { mountBunPath } from "./bun-path.js";
import { apiFetch, closeModal, esc, openModal, productName, renderCurrentView, runAction, showToast, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { skelTable, slot } from "../loader.js";

// Keys are the engine's `connection` values (TargetStatus.connection)
const CONNECTION_META = {
  "gbrain-dock": { label: t("harness.connManaged"), cls: "pill-ok" },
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
  json_replace: t("harness.opJsonReplace"),
  json_remove: t("harness.opJsonRemove"),
  block_upsert: t("harness.opBlockUpsert"),
  block_remove: t("harness.opBlockRemove"),
  run: t("harness.opRun"),
  skip: t("harness.opSkip"),
};

function renderStepDiff(step) {
  let cls = "mod";
  let badge = OP_LABEL[step.op] ?? step.op;
  if (step.op === "file_write" || step.op === "json_set" || step.op === "json_replace" || step.op === "block_upsert") {
    cls = "add";
  } else if (step.op === "file_remove" || step.op === "json_remove" || step.op === "block_remove") {
    cls = "rem";
  } else if (step.op === "skip") {
    cls = "skip";
  }

  let detail = "";
  if (step.op === "file_write") detail = `${step.bytes ?? "?"} bytes${step.sha256 ? `, sha256 ${step.sha256.slice(0, 12)}…` : ""}`;
  else if (step.op === "json_set" || step.op === "json_replace") detail = `${step.pointer.join(".")} = ${JSON.stringify(step.value, null, 2)}`;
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

/** The button text and the sentence above the change list: connect, disconnect, take over the tool's own entry, or put it back. */
function planModalWording(operation, isRestore, plan) {
  if (operation === "replace") {
    const ownEntryPath = plan.steps.find((step) => step.op === "json_replace" || step.item === "mcp_entry")?.path ?? "";
    return { opLabel: t("harness.opUseDockBrain"), intro: t("harness.replaceIntro", { path: ownEntryPath }) };
  }
  if (isRestore) return { opLabel: t("harness.opRestoreEntry"), intro: t("harness.restoreIntro") };
  return { opLabel: operation === "install" ? t("harness.opApply") : t("harness.opDisconnect"), intro: t("harness.planIntro") };
}

async function openHarnessPlanModal(harness, targetId, operation, isRestore = false) {
  try {
    const plan = await apiFetch("/api/harnesses/plan", {
      method: "POST",
      body: JSON.stringify({ harness, targetId, operation }),
    });

    const { opLabel, intro } = planModalWording(operation, isRestore, plan);
    openModal({
      title: t("harness.planTitle", { target: plan.target.label, op: opLabel }),
      bodyHtml: `
        <div class="muted">${esc(intro)}</div>
        ${planWarningsHtml(plan)}
        <div class="diff-list">
          ${plan.steps.map(renderStepDiff).join("")}
        </div>
      `,
      footerButtons: [
        { label: t("harness.cancel"), cls: "btn-ghost", onClick: closeModal },
        {
          label: t("harness.confirmRun", { op: opLabel }),
          cls: operation === "remove" && !isRestore ? "btn-danger" : "btn-primary",
          onClick: () =>
            runAction("/api/harnesses/apply", {
              body: JSON.stringify({ harness, targetId, operation, confirmed: true }),
              onSuccess: closeModal,
              successMessage: (result) => {
                if (operation === "replace" && result.item.replacedOriginal) return t("harness.replacedToast", { target: plan.target.label, backup: result.item.replacedOriginal.backup });
                if (isRestore) return t("harness.restoredToast", { target: plan.target.label });
                return t("harness.appliedToast", { target: plan.target.label, count: result.appliedSteps });
              },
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
  const toggleOffTitle = item.replacedOriginal ? t("harness.toggleOffRestoreTitle") : t("harness.toggleOffTitle", { product: productName() });
  return `
                      <label class="switch" title="${esc(item.enabled ? toggleOffTitle : t("harness.toggleOnTitle"))}">
                        <input class="harness-toggle" aria-label="${esc(t("harness.colConnection"))} · ${esc(item.target.label)}" type="checkbox" data-h="${harnessId}" data-id="${targetId}" ${item.enabled ? "checked" : ""}>
                      </label>`;
}

/** The tool's own gbrain entry leads to another brain than gbrain-dock's: which one, and how to switch. */
function otherBrainHtml(item) {
  const other = item.otherBrain;
  const text = other.kind === "program"
    ? t("harness.otherBrainProgram", { command: other.command, dockPort: other.dockPort })
    : other.host === "127.0.0.1" || other.host === "localhost"
      ? t("harness.otherBrainLocal", { port: other.port ?? "?", dockPort: other.dockPort })
      : t("harness.otherBrainRemote", { address: other.port ? `${other.host}:${other.port}` : other.host, dockPort: other.dockPort });
  // A tool that can take over its own entry gets the button; the others keep the manual steps
  const fix = item.canReplaceOwnEntry
    ? `<div class="row" style="margin-top:6px;align-items:center;gap:10px;">
        <button class="btn btn-primary btn-xs harness-act" type="button" data-h="${esc(item.target.harness)}" data-id="${esc(item.target.id)}" data-op="replace">${esc(t("harness.useDockBrain"))}</button>
        <span class="muted">${esc(t("harness.useDockBrainHint"))}</span>
      </div>`
    : `<div class="muted">${esc(t("harness.otherBrainFix", { path: other.path }))}</div>`;
  return `
    <div class="row" style="margin-top:6px;align-items:flex-start;">${icon("statusWarn")}<div>
      <div>${esc(text)}</div>
      ${fix}
    </div></div>`;
}

/** After a replace: where the user's own entry is saved, and the button that puts it back. */
function replacedOriginalHtml(item) {
  const original = item.replacedOriginal;
  if (!original) return "";
  const text = original.isBackupPresent ? t("harness.replacedNotice", { backup: original.backup }) : t("harness.replacedNoticeGone", { backup: original.backup });
  const restoreButton = original.isBackupPresent
    ? `<div style="margin-top:6px;"><button class="btn btn-ghost btn-xs harness-act" type="button" data-h="${esc(item.target.harness)}" data-id="${esc(item.target.id)}" data-op="remove" data-restore="1">${esc(t("harness.restoreOwnEntry"))}</button></div>`
    : "";
  return `
    <div class="row" style="margin-top:6px;align-items:flex-start;">${icon("statusInfo")}<div>
      <div>${esc(text)}</div>
      ${restoreButton}
    </div></div>`;
}

/** The main line under the profile name: whether the connection format was verified, and a notice when the tool uses another brain. */
function harnessSummaryHtml(item) {
  return `<div class="muted" style="margin-top:3px;">${esc(VERIFICATION_LABEL[item.verification] ?? item.verification)}</div>${item.otherBrain ? otherBrainHtml(item) : ""}${replacedOriginalHtml(item)}`;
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
  return `<span class="pill ${meta.cls}">${esc(meta.label)}</span> ${extra}${item.live ? `<div class="muted">${esc(t("mcp." + item.live))}</div>` : ""}`;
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
      withBusy(button, () => openHarnessPlanModal(button.dataset.h, button.dataset.id, button.dataset.op, button.dataset.restore === "1")),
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

// Rows waiting for the server are checked again shortly (stops when the screen is left)
const RECHECK_MILLISECONDS = 5000;
let recheckTimer = null;

function scheduleRecheck(root, items, signal) {
  clearTimeout(recheckTimer);
  if (!JSON.stringify(items).includes('"live":"preparing"')) return;
  recheckTimer = setTimeout(async () => {
    if (signal?.aborted || !root.querySelector("#harness-table")) return;
    const next = await apiFetch("/api/harnesses?refresh=1", { signal }).catch(() => null);
    if (!next) return;
    root.querySelector("#harness-table").innerHTML = harnessTableHtml(next);
    bindHarnessToggles(root);
    scheduleRecheck(root, next, signal);
  }, RECHECK_MILLISECONDS);
}

export async function renderHarnesses(root, ctx) {
  ctx.frame(`
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("harness.pageTitle")}</div>
          <div class="muted">${t("harness.pageDesc", { product: productName() })}</div>
        </div>
        <button id="refresh-mcp" class="btn btn-sm">${t("mcp.refresh")}</button>
      </div>
    </div>
    <div id="bun-path"></div>
    ${slot("harness-table", skelTable(4))}
  `);

  const refresh = root.querySelector("#refresh-mcp");
  refresh.onclick = async () => {
    refresh.disabled = true;
    try {
      const items = await apiFetch("/api/harnesses?refresh=1");
      root.querySelector("#harness-table").innerHTML = harnessTableHtml(items);
      bindHarnessToggles(root);
      scheduleRecheck(root, items, ctx.signal);
    } catch { showToast(t("mcp.broken")); }
    finally { refresh.disabled = false; }
  };
  await ctx.card(root.querySelector("#harness-table"), {
    key: "harnesses:list",
    label: t("harness.cardLabel"),
    load: (signal) => apiFetch("/api/harnesses", { signal }),
    render: (items, element) => {
      element.innerHTML = harnessTableHtml(items);
      bindHarnessToggles(root);
      scheduleRecheck(root, items, ctx.signal);
      void mountBunPath(root.querySelector("#bun-path"), items);
    },
  });
}
