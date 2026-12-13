// Device tokens of the server view: pick a store, list its tokens, connect a new device, revoke. A new key is shown once.

import { apiFetch, closeModal, esc, fmtTime, showToast } from "../core.js";
import { t } from "../i18n.js";
import { errorCard, skelTable } from "../loader.js";
import { confirmAction, fieldValue, formModal, inputHtml, NO_DATA, PERSONAL_STORE, post, scopeSelectHtml, showKey, storeName } from "./server-shared.js";

/** Store whose tokens are listed; kept while the view is redrawn. */
let selected = PERSONAL_STORE;

const scopeText = (scopes) => t(scopes.includes("write") ? "server.readWrite" : "server.readOnly");
const timeHtml = (iso) => (iso ? esc(fmtTime(iso)) : NO_DATA);

function tableHtml({ tokens }) {
  if (!tokens.length) return `<p class="muted">${t("server.noTokens")}</p>`;
  const rows = tokens
    .map(
      (token) => `
      <tr>
        <th scope="row">${esc(token.name)}</th>
        <td>${scopeText(token.scopes)}</td>
        <td><span class="pill ${token.active ? "pill-ok" : "pill-muted"}">${t(token.active ? "server.tokenActive" : "server.tokenRevoked")}</span></td>
        <td>${timeHtml(token.createdAt)}</td>
        <td>${timeHtml(token.lastUsedAt)}</td>
        <td>${token.active ? `<button class="btn btn-xs btn-danger" type="button" data-revoke="${esc(token.id)}" data-name="${esc(token.name)}">${t("server.revoke")}</button>` : ""}</td>
      </tr>`,
    )
    .join("");
  const head = ["server.device", "server.permission", "server.state", "server.created", "server.lastUsed"].map((key) => `<th scope="col">${t(key)}</th>`).join("");
  return `<div class="table-wrap"><table class="table"><thead><tr>${head}<th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function sectionHtml(teams) {
  const stores = [PERSONAL_STORE, ...teams.map((team) => team.project)].map((id) => ({ id, name: storeName(id) }));
  const options = stores.map((store) => `<option value="${esc(store.id)}" ${store.id === selected ? "selected" : ""}>${esc(store.name)}</option>`).join("");
  return `
    <section class="set-section">
      <h3 class="set-heading">${t("server.tokens")}</h3>
      <div class="card">
        <div class="card-header"><select class="select" data-store aria-label="${t("server.store")}">${options}</select><button class="btn btn-sm btn-primary" type="button" data-new-device>${t("server.newDevice")}</button></div>
        <div data-token-list>${skelTable(3)}</div>
      </div>
    </section>`;
}

async function paintList(element, signal) {
  const list = element.querySelector("[data-token-list]");
  const store = selected;
  try {
    const data = await apiFetch(`/api/admin/tokens?${new URLSearchParams({ store })}`, { signal });
    if (store !== selected || !list.isConnected) return;
    list.innerHTML = tableHtml(data);
    for (const button of list.querySelectorAll("[data-revoke]")) button.addEventListener("click", () => confirmRevoke(element, signal, button.dataset));
  } catch (error) {
    if (error.name !== "AbortError" && list.isConnected) list.innerHTML = errorCard(error.message);
  }
}

function confirmRevoke(element, signal, { revoke: id, name }) {
  const store = selected;
  confirmAction({
    title: t("server.revoke"),
    text: t("server.confirmRevoke", { name }),
    label: t("server.revoke"),
    run: async () => {
      await post("tokens/revoke", { store, id });
      showToast(t("server.done"));
      await paintList(element, signal);
    },
  });
}

function askNewDevice(element, signal) {
  const store = selected;
  formModal({
    title: t("server.newDevice"),
    // Same default as the server: the owner's own device may write, a teammate of a team store may only read.
    bodyHtml: `${inputHtml("device-name", t("server.deviceName"), { maxlength: 63, help: t("server.nameRule") })}${scopeSelectHtml("device-scope", store === PERSONAL_STORE ? "read_write" : "read")}`,
    submitLabel: t("server.create"),
    submit: async () => {
      const key = await post("tokens", { store, name: fieldValue("device-name"), scope: fieldValue("device-scope") });
      closeModal();
      showKey(key);
      await paintList(element, signal);
    },
  });
}

/** Draws the token section into `element`. `teamsPromise`: the team stores, empty when the server cannot list them. */
export async function mountTokens(element, signal, teamsPromise) {
  if (!element) return;
  const teams = await teamsPromise;
  if (signal.aborted || !element.isConnected) return;
  if (!teams.some((team) => team.project === selected)) selected = PERSONAL_STORE;
  element.innerHTML = sectionHtml(teams);
  element.querySelector("[data-store]").addEventListener("change", (event) => {
    selected = event.target.value;
    element.querySelector("[data-token-list]").innerHTML = skelTable(3);
    void paintList(element, signal);
  });
  element.querySelector("[data-new-device]").addEventListener("click", () => askNewDevice(element, signal));
  await paintList(element, signal);
}
