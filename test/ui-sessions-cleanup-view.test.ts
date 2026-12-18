// The cleanup section of the sessions screen: what it shows, the question before anything is removed, and the way back.
// The web UI is plain JavaScript, so each case runs in its own bun process with a small document stub.

import { expect, test } from "bun:test";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** Runs `body` with English strings and a minimal DOM; prints the JSON it returns. */
function runInUiProcess(body: string): unknown {
  const script = `
    import { UI_LOCALES } from "./src/ui/assets.ts";
    globalThis.__GBRAIN_DOCK_I18N__ = { lang: "en", strings: UI_LOCALES.en, fallback: UI_LOCALES.en, languages: [] };
    const elements = {};
    const makeElement = () => ({ innerHTML: "", textContent: "", className: "", children: [], classList: { add() {}, remove() {}, contains: () => false }, focus() {}, remove() {}, addEventListener(type, handler) { this.handler = handler; }, appendChild(child) { this.children.push(child); } });
    for (const id of ["modal-backdrop", "modal-title", "modal-body", "modal-footer", "modal-close", "toast-root"]) elements[id] = makeElement();
    globalThis.document = { documentElement: { getAttribute: () => null }, querySelector: () => null, activeElement: null, getElementById: (id) => elements[id] ?? null, createElement: makeElement };
    // A section that draws itself into a stub element; buttons are found by their data attribute in the html
    const section = () => {
      const buttons = {};
      return { buttons, innerHTML: "", querySelector(selector) { const attribute = selector.slice(1, -1); return this.innerHTML.includes(attribute) ? (buttons[attribute] ??= makeElement()) : null; } };
    };
    const ctx = { card: async (element, spec) => { spec.render(await spec.load(), element); } };
    const plan = (overrides) => ({ candidates: [], byReason: { "tool-folder": 0, "tool-instruction": 0, "greeting-only": 0, empty: 0 }, pages: 0, restoreHours: 72, restorablePages: 0, ...overrides });
    const answer = (data) => Response.json({ ok: true, data });
    const output = await (async () => { ${body} })();
    console.log("RESULT " + JSON.stringify(output));
    // A toast keeps its timer for 3.5 s: do not wait for it
    process.exit(0);
  `;
  const run = Bun.spawnSync([process.execPath, "-e", script], { cwd: ROOT });
  const text = run.stdout.toString();
  expect(run.stderr.toString()).toBe("");
  return JSON.parse(text.slice(text.indexOf("RESULT ") + "RESULT ".length));
}

test("a plan with sessions shows the count and asks before removing; the yes sends the removal and reports it", () => {
  const seen = runInUiProcess(`
    const calls = [];
    const candidates = [1, 2, 3].map((index) => ({ sessionId: "s" + index }));
    const cleanupPlan = plan({ candidates, byReason: { "tool-folder": 2, "tool-instruction": 0, "greeting-only": 1, empty: 0 }, pages: 4 });
    globalThis.fetch = async (path, init) => {
      calls.push([init?.method ?? "GET", path]);
      return answer(init?.method === "POST" ? { removedSessions: 3, removedPages: 4, failures: [], restoreHours: 72 } : cleanupPlan);
    };
    const { mountSessionsCleanup } = await import("./assets/ui/views/sessions-cleanup.js");
    const element = section();
    await mountSessionsCleanup(element, ctx);
    element.buttons["data-cleanup-review"].handler();
    const asked = { calls: calls.length, title: elements["modal-title"].textContent, body: elements["modal-body"].innerHTML, labels: elements["modal-footer"].children.map((child) => child.textContent) };
    // The second footer button is the removal
    elements["modal-footer"].children[1].handler({ target: { disabled: false } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { html: element.innerHTML, asked, calls, toast: elements["toast-root"].children.map((child) => child.children[0].textContent) };
  `) as { html: string; asked: { calls: number; title: string; body: string; labels: string[] }; calls: string[][]; toast: string[] };
  expect(seen.html).toContain("Stored sessions: 3.");
  expect(seen.html).not.toContain("data-cleanup-restore");
  expect(seen.asked.calls).toBe(1);
  expect(seen.asked.title).toBe("Remove 3 session(s)?");
  expect(seen.asked.body).toContain("<strong>2</strong> ran in a work folder an AI tool made for itself");
  expect(seen.asked.body).toContain("<strong>1</strong> only a greeting");
  expect(seen.asked.body).not.toContain("no message from you");
  expect(seen.asked.body).toContain("removes 4 page(s)");
  expect(seen.asked.body).toContain("72 hours");
  expect(seen.asked.labels).toEqual(["Cancel", "Remove sessions"]);
  expect(seen.calls[1]).toEqual(["POST", "/api/sessions/cleanup"]);
  expect(seen.toast).toEqual(["Removed 3 session(s). You can put them back for 72 hours."]);
});

test("nothing to remove and nothing to put back leaves the section empty; removed pages offer the way back", () => {
  const seen = runInUiProcess(`
    const calls = [];
    let current = plan({});
    globalThis.fetch = async (path, init) => {
      calls.push([init?.method ?? "GET", path]);
      return answer(init?.method === "POST" ? { restoredPages: 5, failures: [] } : current);
    };
    const { mountSessionsCleanup } = await import("./assets/ui/views/sessions-cleanup.js");
    const empty = section();
    await mountSessionsCleanup(empty, ctx);
    current = plan({ restorablePages: 5 });
    const back = section();
    await mountSessionsCleanup(back, ctx);
    back.buttons["data-cleanup-restore"].handler({ currentTarget: { disabled: false } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { empty: empty.innerHTML, back: back.innerHTML, calls: calls.slice(2), toast: elements["toast-root"].children.map((child) => child.children[0].textContent) };
  `) as { empty: string; back: string; calls: string[][]; toast: string[] };
  expect(seen.empty).toBe("");
  expect(seen.back).toContain("Pages that can be put back: 5");
  expect(seen.back).not.toContain("data-cleanup-review");
  expect(seen.calls).toEqual([["POST", "/api/sessions/cleanup/restore"]]);
  expect(seen.toast).toEqual(["Put back 5 page(s)."]);
});
