import { describe, expect, test } from "bun:test";
import { LANGUAGES, MESSAGES, m } from "../src/core/i18n.ts";
import { UI_LOCALES } from "../src/ui/assets.ts";

const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

for (const [name, sets] of [["server", MESSAGES], ["ui", UI_LOCALES]] as const) {
  describe(`${name} locales`, () => {
    const english = sets.en;
    for (const { id } of LANGUAGES) {
      test(`${id} has the same keys and placeholders as en`, () => {
        const table = sets[id];
        expect(Object.keys(table).sort()).toEqual(Object.keys(english).sort());
        const mismatched = Object.keys(english).filter((key) => placeholders(english[key]!).join() !== placeholders(table[key]!).join());
        expect(mismatched).toEqual([]);
        expect(Object.entries(table).filter(([, value]) => !value.trim()).map(([key]) => key)).toEqual([]);
      });
    }
  });
}

describe("m()", () => {
  test("fills placeholders and falls back to the key", () => {
    expect(m("store.02", { port: 3131 }, "en")).toBe("127.0.0.1:3131 answering");
    expect(m("no.such.key", {}, "zh-CN")).toBe("no.such.key");
  });
});
