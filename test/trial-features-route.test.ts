// A retired feature id left in the file must not block later saves.
import { expect, test } from "bun:test";
import { featureRoute } from "../src/ui/server-features.ts";
import type { EngineAdapter } from "../src/ui/types.ts";

test("saving drops retired ids from seen", async () => {
  let saved: string[] = [];
  const api = {
    getFeatureSettings: async () => ({ choices: {}, seen: ["retired"] }),
    saveFeatureSettings: async (patch: { seen: string[] }) => void (saved = patch.seen),
  } as unknown as EngineAdapter;
  const body = async <T>() => ({ id: "activityStrip", isEnabled: true }) as T;
  await featureRoute(api, "POST", "/api/trials", body);
  expect(saved).toEqual(["activityStrip"]);
});
