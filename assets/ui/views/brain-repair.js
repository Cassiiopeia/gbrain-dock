// The card for a copied brain that still writes into the folder it was copied from.
import { apiFetch, esc, runAction, withBusy } from "../core.js";

let isPutOff = false;
// Pressed and not answered yet: a page that is loaded again starts from the plain card
let isAsking = false;
let timer = 0;

export async function mountBrainRepair(slot, signal) {
  if (!slot || isPutOff) return;
  const card = await apiFetch(`/api/brain-repair${isAsking ? "?asking=1" : ""}`).catch(() => null);
  if (signal.aborted || !slot.isConnected) return;
  slot.innerHTML = card ? cardHtml(card) : "";
  slot.querySelectorAll("[data-repair]").forEach((button) =>
    button.addEventListener("click", () => {
      const action = button.dataset.repair;
      if (action === "later") {
        isPutOff = true;
        slot.innerHTML = "";
        return;
      }
      if (action === "check") isAsking = true;
      if (action === "cancel" || action === "run") isAsking = false;
      void withBusy(button, () => runAction(`/api/brain-repair/${action}`)).then(() => mountBrainRepair(slot, signal));
    }),
  );
  // The server is down while it runs: the card follows the steps itself
  clearTimeout(timer);
  if (card?.isRunning) timer = setTimeout(() => void mountBrainRepair(slot, signal), 2000);
}

function cardHtml(card) {
  return `
    <div class="card"${card.isError ? ' style="border-color:var(--err);"' : ""}>
      <div class="card-header"><span class="card-title">${esc(card.title)}</span></div>
      ${card.lines.map((line) => `<p style="margin:4px 0; overflow-wrap:anywhere;">${esc(line)}</p>`).join("")}
      ${card.buttons.map((button, index) => `<button class="btn btn-sm${index === 0 ? " btn-primary" : ""}" type="button" data-repair="${esc(button.id)}" style="margin:8px 8px 0 0;">${esc(button.label)}</button>`).join("")}
    </div>`;
}
