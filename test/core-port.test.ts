import { describe, expect, test } from "bun:test";
import { classifyFailure, explainFailure } from "../src/core/failure-reason.ts";
import { scheduleOf } from "../src/core/gbrain-update.ts";
import { makeCtx } from "../src/core/context.ts";
import { planNpmRegistries } from "../src/core/runtime-install.ts";
import { SingleFlight } from "../src/core/single-flight.ts";
import { validateFeed } from "../src/core/feed.ts";

describe("failure reasons", () => {
  test("a refused key and a timeout are told apart, an unknown error keeps its text", () => {
    expect(classifyFailure("gateway answered HTTP 401")).toBe("key");
    expect(classifyFailure("request timed out after 60 s")).toBe("timeout");
    const unknown = explainFailure("something odd");
    expect(unknown.code).toBe("unknown");
    expect(unknown.detail).toBe("something odd");
    expect(unknown.text.length).toBeGreaterThan(0);
  });
});

describe("registry plan", () => {
  test("the configured mirror that passes goes first, a failing one still comes last", async () => {
    const ctx = makeCtx({ home: "./.tmp/core-port" });
    ctx.config.network.npmRegistry = "https://mirror.example.test/npm/";
    const fetchFn = (async (url: string) => (String(url).startsWith("https://mirror.example.test") ? new Response("{}", { status: 503 }) : Response.json({ name: "zod" }))) as unknown as Parameters<typeof planNpmRegistries>[1];
    const plan = await planNpmRegistries(ctx, fetchFn);
    expect(plan.order).toEqual(["https://registry.npmjs.org", "https://mirror.example.test/npm"]);
  });
});

describe("single flight", () => {
  test("a second start while the first awaits is refused", async () => {
    const flight = new SingleFlight();
    const first = flight.run(() => Bun.sleep(20), () => new Error("busy"));
    await expect(flight.run(async () => 1, () => new Error("busy"))).rejects.toThrow("busy");
    await first;
    expect(await flight.run(async () => 2, () => new Error("busy"))).toBe(2);
  });
});

describe("update schedule", () => {
  test("next check is the last check plus the interval, only while auto update is on", () => {
    const ctx = makeCtx({ home: "./.tmp/core-port" });
    ctx.config.gbrain.checkIntervalHours = 3;
    const state = { autoUpdate: true, lastCheckAt: "2026-01-01T00:00:00.000Z", updateAvailable: true } as never;
    const out = scheduleOf(ctx, state, "busy");
    expect(out.nextCheckAt).toBe("2026-01-01T03:00:00.000Z");
    expect(out.deferred).toBe("busy");
    expect(scheduleOf(ctx, { ...(state as object), autoUpdate: false } as never, null).nextCheckAt).toBeNull();
  });
});

describe("release feed platforms", () => {
  const base = { version: "1.2.3", url: "https://example.test/a.exe", sha256: "a".repeat(64) };
  test("valid platform entries are kept, malformed ones ignored", () => {
    const feed = validateFeed({ ...base, platforms: { "darwin-arm64": { url: "https://example.test/a.dmg", sha256: "B".repeat(64) }, "darwin-x64": { url: "ftp://x", sha256: "c" } } });
    expect(Object.keys(feed.platforms)).toEqual(["darwin-arm64"]);
    expect(feed.platforms["darwin-arm64"]!.sha256).toBe("b".repeat(64));
    expect(validateFeed(base).platforms).toEqual({});
  });
});
