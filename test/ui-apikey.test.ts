import { describe, expect, test } from "bun:test";
import { ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import { maskSecret } from "../src/core/redact.ts";
import { createUiApi } from "../src/ui/api.ts";
import { createMockAdapter } from "../src/ui/mock/store.ts";
import { createUiHandler } from "../src/ui/server.ts";

describe("maskSecret", () => {
  test("long keys show the first 6 and last 4 characters", () => {
    expect(maskSecret("sk-abcdefghijklmnopqrstuvwxyz0123")).toBe("sk-abc****0123");
    expect(maskSecret("abcdefghijklmnopqrst")).toBe("abcdef****qrst");
    expect(maskSecret("  abcdefghijklmnopqrst  ")).toBe("abcdef****qrst");
  });

  test("short keys show at most half of their characters", () => {
    expect(maskSecret("abcdefghijkl")).toBe("abc****jkl");
    expect(maskSecret("abcdefg")).toBe("ab****g");
    for (const value of ["", "a", "abcd", "abcdef"]) expect(maskSecret(value)).toBe("****");
    for (let length = 1; length <= 40; length++) {
      const value = "x".repeat(length);
      const visible = maskSecret(value).replace("****", "").length;
      expect(visible * 2).toBeLessThanOrEqual(length);
      expect(visible).toBeLessThanOrEqual(10);
    }
  });
});

describe("mock adapter API key parity", () => {
  const TOKEN = "mock-ui-token-0123456789";
  const PORT = 39132;
  const host = `127.0.0.1:${PORT}`;

  function mockUi() {
    const handler = createUiHandler({ api: createUiApi(createMockAdapter()), token: TOKEN, port: () => PORT });
    return (method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) => {
      const headers: Record<string, string> = { host };
      const token = opts.token === undefined ? TOKEN : opts.token;
      if (token) headers[ENGINE_TOKEN_HEADER] = token;
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      return handler(new Request(`http://${host}${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }));
    };
  }

  test("views carry only the masked key; reveal needs the token and is not cached", async () => {
    const ui = mockUi();
    const KEY = "sk-mock-change-test-0123456789";
    expect((await ui("POST", "/api/onboarding/apikey", { body: { apiKey: KEY } })).status).toBe(200);

    for (const path of ["/api/onboarding", "/api/settings", "/api/status"]) {
      const text = await (await ui("GET", path)).text();
      expect(text).not.toContain(KEY);
    }
    const onboarding = (await (await ui("GET", "/api/onboarding")).json()).data;
    const settings = (await (await ui("GET", "/api/settings")).json()).data;
    expect(onboarding.apiKeyMasked).toBe(maskSecret(KEY));
    expect(settings.apiKeyMasked).toBe(maskSecret(KEY));
    expect(settings.hasApiKey).toBe(true);

    expect((await ui("POST", "/api/apikey/reveal", { token: null, body: {} })).status).toBe(401);
    expect((await ui("POST", "/api/apikey/reveal", { token: "wrong", body: {} })).status).toBe(401);
    const revealed = await ui("POST", "/api/apikey/reveal", { body: {} });
    expect(revealed.status).toBe(200);
    expect(revealed.headers.get("cache-control")).toBe("no-store");
    expect((await revealed.json()).data.apiKey).toBe(KEY);
  });
});
