// Nothing but a choice turns a trial on, and only known ids are stored.
import { describe, expect, test } from "bun:test";
import { applyConfigPatch } from "../src/commands/config.ts";
import { loadConfig } from "../src/core/config.ts";
import { featureViews } from "../src/core/trial-features.ts";
import { tempCtx } from "./engine-helpers.ts";

describe("trial features", () => {
  test("off until kept, kept survives a reload, unknown ids are refused", () => {
    const ctx = tempCtx();
    expect(featureViews(loadConfig(ctx.stateDir).features)[0]).toMatchObject({ isEnabled: false, isSeen: false });
    applyConfigPatch(ctx, { features: { choices: { activityStrip: true }, seen: ["activityStrip"] } });
    expect(featureViews(loadConfig(ctx.stateDir).features)[0]).toMatchObject({ isEnabled: true, isSeen: true });
    expect(() => applyConfigPatch(ctx, { features: { choices: { other: true } } })).toThrow("unknown feature");
  });

  test("a default feature stays off for a person who turned it off", () => {
    const [view] = featureViews({ choices: { x: false }, seen: [] }, [{ id: "x", stage: "default" }]);
    expect(view.isEnabled).toBe(false);
  });
});
