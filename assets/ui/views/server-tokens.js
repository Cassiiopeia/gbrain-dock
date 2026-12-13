// Device tokens of the server view: pick a store, list its tokens, connect a new device, revoke. A new key is shown once.

import { apiFetch, closeModal, copyText, esc, fmtTime, openModal, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { errorCard, skelTable } from "../loader.js";

const PERSONAL_STORE = "personal";
const NO_DATA = "-";

/** Store whose tokens are listed; kept while the view is redrawn. */
let selected = PERSONAL_STORE;

const scopeText = (scopes) => t(scopes.includes("write") ? "server.readWrite" : "server.readOnly");
const timeHtml = (iso) => (iso ? esc(fmtTime(iso)) : NO_DATA);
const post = (path, body) => apiFetch(`/api/admin/${path}`, { method: "POST", body: JSON.stringify(body) });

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
  const stores = [{ id: PERSONAL_STORE, name: t("server.personalStore") }, ...teams.map((team) => ({ id: team.project, name: team.project }))];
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
  openModal({
    title: t("server.revoke"),
    bodyHtml: `<p>${esc(t("server.confirmRevoke", { name }))}</p>`,
    footerButtons: [
      { label: t("server.cancel"), onClick: closeModal },
      {
        label: t("server.revoke"),
        cls: "btn-danger",
        onClick: () => {
          closeModal();
          post("tokens/revoke", { store, id })
            .then(() => (showToast(t("server.done")), paintList(element, signal)))
            .catch((error) => showToast(error.message, "err"));
        },
      },
    ],
  });
}

function showKey(key) {
  const field = (label, value) => `<div class="field"><label>${label}</label><input class="input mono" readonly value="${esc(value)}"></div>`;
  openModal({
    title: t("server.keyReady"),
    bodyHtml: `<p>${t("server.keyOnce")}</p>${field(t("server.key"), key.secret)}${field(t("server.address"), key.mcpUrl)}`,
    footerButtons: [
      { label: t("server.copyKey"), onClick: () => void copyText(key.secret).then(() => showToast(t("server.copied")), (error) => showToast(error.message, "err")) },
      { label: t("server.close"), cls: "btn-primary", onClick: closeModal },
    ],
  });
}

function askNewDevice(element, signal) {
  const store = selected;
  // Same default as the server: the owner's own device may write, a teammate of a team store may only read.
  const fallback = store === PERSONAL_STORE ? "read_write" : "read";
  const option = (value, key) => `<option value="${value}" ${value === fallback ? "selected" : ""}>${t(key)}</option>`;
  openModal({
    title: t("server.newDevice"),
    bodyHtml: `
      <div class="field"><label for="device-name">${t("server.deviceName")}</label><input class="input" id="device-name" maxlength="63" autocomplete="off" aria-describedby="device-rule"><p class="muted" id="device-rule">${t("server.nameRule")}</p></div>
      <div class="field"><label for="device-scope">${t("server.permission")}</label><select class="select" id="device-scope">${option("read_write", "server.readWrite")}${option("read", "server.readOnly")}</select></div>
      <p class="muted" id="device-error" role="alert"></p>`,
    footerButtons: [
      { label: t("server.cancel"), onClick: closeModal },
      {
        label: t("server.create"),
        cls: "btn-primary",
        onClick: (event) =>
          void withBusy(event.currentTarget, async () => {
            try {
              const name = document.getElementById("device-name").value.trim();
              const key = await post("tokens", { store, name, scope: document.getElementById("device-scope").value });
              closeModal();
              showKey(key);
              await paintList(element, signal);
            } catch (error) {
              document.getElementById("device-error").textContent = error.message;
            }
          }),
      },
    ],
  });
}

/** Draws the token section into `element`. A server without team stores (or that cannot list them) offers the personal one. */
export async function mountTokens(element, signal) {
  if (!element) return;
  const teams = await apiFetch("/api/admin/teams", { signal })
    .then((data) => data.teams)
    .catch(() => []);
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
