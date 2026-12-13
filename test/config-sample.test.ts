import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/core/config.ts";

// update.auto stays out: written into a real config.json it would count as the user's explicit choice.
test("config.sample.json shows every default setting", () => {
  const { update, ...rest } = DEFAULT_CONFIG;
  const { auto: _auto, ...updateRest } = update;
  expect(JSON.parse(readFileSync(join(import.meta.dir, "..", "config.sample.json"), "utf8"))).toEqual({ ...rest, update: updateRest });
});
