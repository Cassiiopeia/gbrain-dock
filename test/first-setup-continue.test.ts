// The button on the found-on-this-PC page is the person's yes: pressing it starts the install, showing the page does not

import { expect, test } from "bun:test";

test("first setup Continue starts the install, then shows its steps; opening the page starts nothing", async () => {
  const calls: string[] = [];
  const saved = { document: (globalThis as any).document, fetch: globalThis.fetch };
  Object.assign(globalThis, {
    document: { documentElement: { getAttribute: () => null }, querySelector: () => null },
    fetch: async (path: string, init?: { method?: string }) => (calls.push(`${init?.method ?? "GET"} ${path}`), Response.json({ ok: true, data: {} })),
  });
  try {
    const { setNavigator } = await import("../assets/ui/core.js" as string);
    const { renderFirstSetup } = await import("../assets/ui/views/first-setup.js" as string);
    setNavigator((view: string) => calls.push(`go ${view}`));
    const root = { innerHTML: "", onclick: (_event: unknown) => {}, onchange: null, querySelectorAll: () => [] };
    await renderFirstSetup(root, { signal: undefined, refresh: false });
    expect(calls).toEqual([]);
    root.onclick({ target: { closest: () => ({ dataset: { fs: "go" } }) } });
    await Bun.sleep(30);
    expect(calls).toContain("POST /api/onboarding/flow");
    expect(calls.indexOf("POST /api/onboarding/flow")).toBeLessThan(calls.indexOf("go onboarding"));
  } finally {
    Object.assign(globalThis, saved);
  }
});
