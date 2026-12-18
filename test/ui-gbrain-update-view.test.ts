// The gbrain update card: a rolled back update shows where it failed, why and how long the server was stopped; Update now asks
// first while an AI tool uses gbrain. The web UI is plain JavaScript, so each case runs in its own bun process with a small
// document stub (module state of core.js and i18n.js stays out of the other tests).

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

test("a rolled back update says where it failed, the reason and the seconds the server was stopped", () => {
  const html = runInUiProcess(`
    const { gbrainResultHtml } = await import("./assets/ui/views/gbrain-result.js");
    return gbrainResultHtml({ action: "update", state: "rolled_back", error: "bun add -g github:x/y exited 1: <b>boom</b>", steps: [], failedPhase: "install", serverDownMs: 13400 }, true, false);
  `) as string;
  expect(html).toContain("The update failed while installing the new version, so the previous version and data were put back.");
  expect(html).toContain("Reason: bun add -g github:x/y exited 1: &lt;b&gt;boom&lt;/b&gt;");
  expect(html).toContain("gbrain was stopped for about 13 s during this.");
});

test("an older record without the new fields still reads as before, and an update that never started shows no downtime", () => {
  const [older, aborted] = runInUiProcess(`
    const { gbrainResultHtml } = await import("./assets/ui/views/gbrain-result.js");
    return [
      gbrainResultHtml({ action: "update", state: "rolled_back", error: "old", steps: [] }, true, false),
      gbrainResultHtml({ action: "update", state: "aborted", error: "no package", steps: [] }, true, false),
    ];
  `) as string[];
  expect(older).toContain("The update failed, so the previous version and data were put back.");
  expect(older).not.toContain("stopped for about");
  expect(aborted).toContain("The update did not start");
  expect(aborted).not.toContain("stopped for about");
});

test("Update now asks first when the engine answers tool_in_use, and sends the confirmation only after the yes", () => {
  const seen = runInUiProcess(`
    const calls = [];
    globalThis.fetch = async (path, init) => {
      calls.push(JSON.parse(init.body ?? "{}"));
      return Response.json(calls.length === 1 ? { ok: false, code: "tool_in_use", error: "an AI tool called gbrain" } : { ok: true, data: {} }, { status: calls.length === 1 ? 400 : 200 });
    };
    const { startGbrainUpdate } = await import("./assets/ui/views/gbrain-apply.js");
    const button = { disabled: false };
    await startGbrainUpdate(button, false);
    const afterFirst = { calls: calls.length, title: elements["modal-title"].textContent, body: elements["modal-body"].innerHTML, labels: elements["modal-footer"].children.map((child) => child.textContent) };
    // The second footer button is "Update now"
    elements["modal-footer"].children[1].handler();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { afterFirst, calls };
  `) as { afterFirst: { calls: number; title: string; body: string; labels: string[] }; calls: object[] };
  expect(seen.afterFirst.calls).toBe(1);
  expect(seen.afterFirst.title).toBe("Update gbrain now?");
  expect(seen.afterFirst.body).toContain("An AI tool used gbrain in the last few minutes");
  expect(seen.afterFirst.labels).toEqual(["Not now", "Update now"]);
  expect(seen.calls).toEqual([{}, { isBusyConfirmed: true }]);
});
