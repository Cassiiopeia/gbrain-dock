// A login in an address never reaches a message or a progress line (#385).
import { expect, test } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { downloadFile } from "../src/core/download.ts";
import { redactText } from "../src/core/redact.ts";
import { setLanguage } from "../src/core/i18n.ts";

test("a failed download does not print the login, also with @ in the password", async () => {
  expect(redactText("GET http://kim:pa@ss@mirror.local/a.tar.gz")).toBe("GET http://<secret>@mirror.local/a.tar.gz");
  const url = "http://kim:pa@ssword@mirror.local/a.tar.gz";
  // The sentence follows the language; this PC's own may not be English
  setLanguage("en");
  const failure = downloadFile(url, join(tmpdir(), "gbrain-dock-login-address"), { fetch: async () => new Response("no", { status: 401 }) });
  await expect(failure).rejects.toThrow("GET http://<secret>@mirror.local/a.tar.gz answered 401");
});
