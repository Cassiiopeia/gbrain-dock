import { t } from "./i18n.js";

// The page carries no token (ui/session.ts): it trades the one-time code in its address for it and keeps it for this tab.
// Only the mock screen writes one into the page.
const SESSION_KEY = "gbrain-dock-session";
const pageToken = document.querySelector('meta[name="gbrain-dock-token"]')?.getAttribute("content") ?? "";
const sessionCode = /~k=([0-9a-f]+)$/.exec(location.hash)?.[1];
// Out of the address before anything reads the view name from it
if (sessionCode) history.replaceState(null, "", `${location.pathname}${location.search}${location.hash.replace(/#?~k=[0-9a-f]+$/, "")}`);
export const session = sessionCode ? startSession(sessionCode) : Promise.resolve(pageToken || sessionStorage.getItem(SESSION_KEY) || "");

async function startSession(code) {
  try {
    const response = await fetch("/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    const token = (await response.json()).data?.token;
    if (token) sessionStorage.setItem(SESSION_KEY, token);
  } catch {
    // The requests that follow fail and say how to open the page
  }
  return sessionStorage.getItem(SESSION_KEY) ?? "";
}

let isReopenShown = false;

/** This page has no session: says how to get one, beside the page, so a dialog and what was typed stay as they are. */
export function showReopenNotice() {
  if (isReopenShown) return;
  isReopenShown = true;
  const notice = document.createElement("div");
  notice.id = "reopen-notice";
  notice.className = "card";
  notice.setAttribute("role", "alert");
  notice.style.cssText = "position:fixed;z-index:1000;left:50%;bottom:16px;transform:translateX(-50%);width:min(560px,92vw);box-shadow:0 8px 32px rgba(0,0,0,.45);";
  notice.innerHTML = '<strong></strong><p></p><button type="button" class="btn btn-sm"></button>';
  notice.querySelector("strong").textContent = t("session.title");
  notice.querySelector("p").textContent = t("session.body", { product: document.querySelector(".brand-title")?.textContent?.trim() || "gbrain" });
  notice.querySelector("button").textContent = t("brains.close");
  notice.querySelector("button").addEventListener("click", () => notice.remove());
  document.body.appendChild(notice);
}
