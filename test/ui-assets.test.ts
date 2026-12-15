import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { createUiApi } from "../src/ui/api.ts";
import { UI_ASSETS } from "../src/ui/assets.ts";
import { createMockAdapter } from "../src/ui/mock/store.ts";
import { createUiHandler } from "../src/ui/server.ts";

const ASSET_DIR = join(import.meta.dir, "..", "assets", "ui");
const PORT = 39133;
const host = `127.0.0.1:${PORT}`;
const EXPECTED_TYPE: Record<string, string> = { ".js": "application/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png", ".svg": "image/svg+xml" };

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [`/${relative(ASSET_DIR, path).replace(/\\/g, "/")}`];
  });
}

function handler() {
  const handle = createUiHandler({ api: createUiApi(createMockAdapter()), token: "ui-assets-token-0123456789", port: () => PORT });
  return (path: string) => handle(new Request(`http://${host}${path}`, { headers: { host } }));
}

/** Paths a module file imports (relative specifiers), resolved against its own path. */
function importsOf(path: string, body: string): string[] {
  return [...body.matchAll(/^\s*import\s[^"']*["'](\.{1,2}\/[^"']+)["']/gm)].map((match) => posix.join(posix.dirname(path), match[1]));
}

describe("web UI assets", () => {
  test("every file under assets/ui is embedded", async () => {
    const files = listFiles(ASSET_DIR).filter((path) => path !== "/index.html" && !path.startsWith("/locales/"));
    expect(Object.keys(UI_ASSETS).sort()).toEqual(files.sort());
    for (const path of files) {
      const body = UI_ASSETS[path].body;
      if (typeof body === "string") expect(body).toBe(readFileSync(join(ASSET_DIR, path), "utf8"));
      else expect(Buffer.from(await body.arrayBuffer()).equals(readFileSync(join(ASSET_DIR, path)))).toBe(true);
    }
  });

  test("index.html and every module import are served with the right content type", async () => {
    const get = handler();
    const index = await get("/");
    expect(index.status).toBe(200);
    const html = await index.text();
    const pending = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]);
    expect(pending).toContain("/app.js");
    const served = new Set<string>();
    while (pending.length) {
      const path = pending.pop()!;
      if (served.has(path)) continue;
      const response = await get(path);
      expect({ path, status: response.status }).toEqual({ path, status: 200 });
      expect(response.headers.get("content-type")).toStartWith(EXPECTED_TYPE[posix.extname(path)]);
      served.add(path);
      if (path.endsWith(".js")) pending.push(...importsOf(path, await response.text()));
    }
    expect([...served].filter((path) => path.endsWith(".js")).sort()).toEqual(Object.keys(UI_ASSETS).filter((path) => path.endsWith(".js")).sort());
  });

  test("unknown and prototype paths are not served", async () => {
    const get = handler();
    expect((await get("/views/missing.js")).status).toBe(404);
    expect((await get("/constructor")).status).toBe(404);
  });
});
