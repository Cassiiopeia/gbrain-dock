// The answer about a gbrain the user already runs: which jobs may run, what is blocked, and that nothing changes before an answer.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { existingGbrainStatePath, saveExistingGbrainChoice } from "../src/onboarding/existing-gbrain-choice.ts";
import { existingGbrainJobPolicy } from "../src/onboarding/existing-gbrain-hold.ts";
import { refuseUpdateOfUsersGbrain } from "../src/serve/api-existing-gbrain.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

describe("what may run beside a gbrain the user installed first", () => {
  test("no answer yet: every job is held, nothing is blocked, and no file is written", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const policy = existingGbrainJobPolicy(ctx);
    expect(policy).toMatchObject({ isHeld: true, choice: null, isUpdateBlocked: false });
    expect(policy.enabledJobs.size).toBe(0);
    expect(() => readFileSync(existingGbrainStatePath(ctx))).toThrow();
  });
});

describe("the answer through the engine routes", () => {
  test("the gbrain Update is refused for a gbrain kept as is, and allowed again after another answer", () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is");
    expect(() => refuseUpdateOfUsersGbrain(ctx)).toThrow(/does not update it/);
    saveExistingGbrainChoice(ctx, "later");
    expect(() => refuseUpdateOfUsersGbrain(ctx)).not.toThrow();
  });
});
