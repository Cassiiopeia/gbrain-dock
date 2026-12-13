import { expect, test } from "bun:test";
import { adminRoute } from "../src/ui/server-admin.ts";

test("admin routes pass method, path, query and body to the engine; other paths are left alone", async () => {
  const calls: unknown[] = [];
  const api = { adminRequest: async (...request: unknown[]) => (calls.push(request), "ok") };
  const body = async <T>() => ({ action: "restart" }) as T;
  expect(await adminRoute(api, "GET", "/api/admin/server/logs", "?lines=5", body)).toEqual({ data: "ok" });
  expect(await adminRoute(api, "POST", "/api/admin/server/control", "", body)).toEqual({ data: "ok" });
  expect(await adminRoute(api, "GET", "/api/administrator", "", body)).toBeUndefined();
  expect(await adminRoute(api, "DELETE", "/api/admin", "", body)).toBeUndefined();
  expect(calls).toEqual([["GET", "/admin/server/logs?lines=5", undefined], ["POST", "/admin/server/control", { action: "restart" }]]);
});
