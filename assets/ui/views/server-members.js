// Members of the server view: add, edit, end; per member the keys: issue, link an existing token, show again, revoke.

import { apiFetch, closeModal, esc, fmtTime, showToast } from "../core.js";
import { t } from "../i18n.js";
import { errorCard, skelTable } from "../loader.js";
import { confirmAction, fieldValue, formModal, inputHtml, NO_DATA, post, scopeSelectHtml, selectHtml, showKey, storeName, storeSelectHtml, PERSONAL_STORE } from "./server-shared.js";

/** Member whose keys are open; kept while the view is redrawn. */
let openMemberId = null;

const button = (act, id, label, cls = "") => `<button class="btn btn-xs ${cls}" type="button" data-act="${act}" data-id="${esc(id)}">${label}</button>`;
const headHtml = (keys) => `<thead><tr>${keys.map((key) => `<th scope="col">${t(key)}</th>`).join("")}<th></th></tr></thead>`;
const tableHtml = (head, rows) => `<div class="table-wrap"><table class="table">${headHtml(head)}<tbody>${rows.join("")}</tbody></table></div>`;

function memberRowHtml(member) {
  const actions = [button("keys", member.id, t("server.keys"))];
  if (member.active) actions.push(button("edit", member.id, t("server.edit")));
  if (member.active && !member.owner) actions.push(button("end", member.id, t("server.endMember"), "btn-danger"));
  return `
    <tr>
      <th scope="row">${esc(member.displayName || member.handle)} <span class="muted">${esc(member.handle)}</span></th>
      <td><span class="pill ${member.active ? "pill-ok" : "pill-muted"}">${t(member.active ? "server.tokenActive" : "server.ended")}</span></td>
      <td>${member.activeKeyCount}</td>
      <td>${esc(member.stores.map(storeName).join(", ") || NO_DATA)}</td>
      <td>${actions.join(" ")}</td>
    </tr>`;
}

function keyRowHtml(key) {
  const actions = [];
  if (!key.revoked && key.canReveal) actions.push(button("reveal", key.id, t("server.showAgain")));
  if (!key.revoked) actions.push(button("revoke-key", key.id, t("server.revoke"), "btn-danger"));
  return `
    <tr>
      <th scope="row">${esc(key.name)}</th>
      <td>${esc(storeName(key.store))}</td>
      <td>${t(key.scopes.includes("write") ? "server.readWrite" : "server.readOnly")}</td>
      <td><span class="pill ${key.revoked ? "pill-muted" : "pill-ok"}">${t(key.revoked ? "server.tokenRevoked" : "server.tokenActive")}</span></td>
      <td>${key.lastUsedAt ? esc(fmtTime(key.lastUsedAt)) : NO_DATA}</td>
      <td>${actions.join(" ")}</td>
    </tr>`;
}

const fieldsHtml = (member = {}) =>
  `${inputHtml("member-name", t("server.displayName"), { value: member.displayName })}${inputHtml("member-contact", t("server.contact"), { value: member.contact })}${inputHtml("member-memo", t("server.memo"), { value: member.memo })}`;
const fields = () => ({ displayName: fieldValue("member-name"), contact: fieldValue("member-contact"), memo: fieldValue("member-memo") });

/** Draws the member section into `element`; `teamsPromise` names the stores a key can open. */
export async function mountMembers(element, signal, teamsPromise) {
  if (!element) return;
  const teams = await teamsPromise;
  let list;
  try {
    list = await apiFetch("/api/admin/members", { signal });
  } catch (error) {
    if (error.name !== "AbortError" && element.isConnected) element.innerHTML = errorCard(error.message, { title: t("server.members") });
    return;
  }
  if (signal.aborted || !element.isConnected) return;
  const again = () => mountMembers(element, signal, teamsPromise);
  const opened = list.members.find((member) => member.id === openMemberId);
  element.innerHTML = `
    <section class="set-section">
      <h3 class="set-heading">${t("server.members")}${list.canIssueKeys ? "" : `<span class="set-about">${t("server.cannotIssue")}</span>`}</h3>
      <div class="card">
        <div class="card-header"><span></span><button class="btn btn-sm btn-primary" type="button" data-act="add">${t("server.addMember")}</button></div>
        ${tableHtml(["server.member", "server.state", "server.keys", "server.store"], list.members.map(memberRowHtml))}
      </div>
      ${opened ? `<div class="card" data-keys>${skelTable(2)}</div>` : ""}
    </section>`;

  const done = async () => {
    closeModal();
    showToast(t("server.done"));
    await again();
  };
  const actions = {
    add: () =>
      formModal({
        title: t("server.addMember"),
        bodyHtml: `${inputHtml("member-handle", t("server.handle"), { maxlength: 40, help: t("server.handleRule") })}${fieldsHtml()}`,
        submitLabel: t("server.create"),
        submit: async () => {
          await post("members", { handle: fieldValue("member-handle"), ...fields() });
          await done();
        },
      }),
    edit: (member) =>
      formModal({
        title: t("server.edit"),
        bodyHtml: fieldsHtml(member),
        submitLabel: t("server.save"),
        submit: async () => {
          await post("members/edit", { memberId: member.id, ...fields() });
          await done();
        },
      }),
    end: (member) =>
      confirmAction({
        title: t("server.endMember"),
        text: t("server.confirmEnd", { name: member.displayName || member.handle, count: member.activeKeyCount }),
        label: t("server.endMember"),
        run: async () => {
          await post("members/end", { memberId: member.id });
          await done();
        },
      }),
    keys: (member) => {
      openMemberId = openMemberId === member.id ? null : member.id;
      void again();
    },
  };
  for (const node of element.querySelectorAll("[data-act]")) node.addEventListener("click", () => actions[node.dataset.act](list.members.find((member) => member.id === node.dataset.id)));
  if (opened) await paintKeys(element.querySelector("[data-keys]"), opened, { signal, teams, canIssue: list.canIssueKeys && opened.active, done });
}

function issueKey(member, teams, done) {
  formModal({
    title: t("server.issueKey"),
    bodyHtml: `${storeSelectHtml("key-store", teams, PERSONAL_STORE)}${inputHtml("key-name", t("server.keyName"), { maxlength: 63, help: t("server.nameRule") })}${scopeSelectHtml("key-scope", "read")}`,
    submitLabel: t("server.create"),
    submit: async () => {
      const key = await post("keys", { memberId: member.id, store: fieldValue("key-store"), name: fieldValue("key-name"), scope: fieldValue("key-scope") });
      await done();
      showKey(key);
    },
  });
}

/** A token made outside the member list (the device list, the server's page) is handed to this member. */
function linkToken(member, teams, done) {
  formModal({
    title: t("server.linkToken"),
    bodyHtml: `${storeSelectHtml("link-store", teams, PERSONAL_STORE)}${selectHtml("link-token", t("server.token"), [])}`,
    submitLabel: t("server.link"),
    submit: async () => {
      await post("keys/link", { memberId: member.id, store: fieldValue("link-store"), tokenId: fieldValue("link-token") });
      await done();
    },
  });
  const storeSelect = document.getElementById("link-store");
  const tokenSelect = document.getElementById("link-token");
  const fill = async () => {
    tokenSelect.innerHTML = "";
    try {
      const { tokens } = await apiFetch(`/api/admin/keys/unrecorded?${new URLSearchParams({ store: storeSelect.value })}`);
      tokenSelect.innerHTML = tokens.map((token) => `<option value="${esc(token.id)}">${esc(token.name)}</option>`).join("");
    } catch (error) {
      document.getElementById("server-form-error").textContent = error.message;
    }
  };
  storeSelect.addEventListener("change", () => void fill());
  void fill();
}

/** Showing a key again needs the management key once more. */
function revealKey(keyId) {
  formModal({
    title: t("server.showAgain"),
    bodyHtml: inputHtml("admin-key", t("server.adminKey"), { type: "password", maxlength: 200 }),
    submitLabel: t("server.showAgain"),
    submit: async () => {
      const key = await post("keys/reveal", { keyId, adminKey: fieldValue("admin-key") });
      closeModal();
      showKey(key);
    },
  });
}

async function paintKeys(host, member, { signal, teams, canIssue, done }) {
  let keys;
  try {
    ({ keys } = await apiFetch(`/api/admin/keys?${new URLSearchParams({ memberId: member.id })}`, { signal }));
  } catch (error) {
    if (error.name !== "AbortError" && host.isConnected) host.innerHTML = errorCard(error.message);
    return;
  }
  if (!host.isConnected) return;
  host.innerHTML = `
    <div class="card-header"><h3 class="card-title">${esc(t("server.keysOf", { name: member.displayName || member.handle }))}</h3>
      <span>${member.active ? `<button class="btn btn-sm" type="button" data-link>${t("server.linkToken")}</button>` : ""} ${canIssue ? `<button class="btn btn-sm btn-primary" type="button" data-issue>${t("server.issueKey")}</button>` : ""}</span></div>
    ${keys.length ? tableHtml(["server.keyName", "server.store", "server.permission", "server.state", "server.lastUsed"], keys.map(keyRowHtml)) : `<p class="muted">${t("server.noKeys")}</p>`}`;
  host.querySelector("[data-issue]")?.addEventListener("click", () => issueKey(member, teams, done));
  host.querySelector("[data-link]")?.addEventListener("click", () => linkToken(member, teams, done));
  for (const node of host.querySelectorAll('[data-act="reveal"]')) node.addEventListener("click", () => revealKey(node.dataset.id));
  for (const node of host.querySelectorAll('[data-act="revoke-key"]')) {
    const key = keys.find((entry) => entry.id === node.dataset.id);
    node.addEventListener("click", () =>
      confirmAction({
        title: t("server.revoke"),
        text: t("server.confirmRevoke", { name: key.name }),
        label: t("server.revoke"),
        run: async () => {
          await post("keys/revoke", { keyId: key.id });
          await done();
        },
      }),
    );
  }
}
