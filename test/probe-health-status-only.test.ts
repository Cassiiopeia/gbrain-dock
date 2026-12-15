import { expect, test } from "bun:test";
import { probeHealth } from "../src/serve/probes.ts";

const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("status-only gbrain (503 unavailable) is up but has no brain", async () => {
  const probe = await probeHealth(3391, { fetch: answer(503, { status: "unavailable", contract_version: 1 }) });
  expect(probe).toMatchObject({ ok: false, answered: true, isBrainMissing: true });
});

test("a plain 503 or a healthy answer is not read as missing brain", async () => {
  expect((await probeHealth(3391, { fetch: answer(503, { status: "error" }) })).isBrainMissing).toBe(false);
  expect(await probeHealth(3391, { fetch: answer(200, { status: "ok", version: "1" }) })).toMatchObject({ ok: true, isBrainMissing: false });
});
