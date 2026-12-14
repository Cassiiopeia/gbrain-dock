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

describe("English counts", () => {
  const english = UI_LOCALES.en;
  const fill = (key: string, count: number) => english[key]!.replace("{count}", String(count));

  test("the first-run guide's test search reads right for 1 and 2 results, and 0 has its own text", () => {
    expect(fill("guide.testFound", 1)).toBe("Search works. Results found: 1");
    expect(fill("guide.testFound", 2)).toBe("Search works. Results found: 2");
    expect(english["guide.testEmpty"]).toBe("Search works. Nothing matched yet.");
  });

  // "{count} results" reads "1 results". A count goes after a label ("Results: {count}") or before a word that fits any number ("1 failed", "1 key(s)").
  const FITS_ANY_NUMBER = new Set(["already", "in", "missing", "failed", "with", "shown", "summarized", "per", "not", "more", "including"]);
  // Only shown for more than 500 documents.
  const NEVER_ONE = new Set(["folders.addedEstimate"]);

  test("no {count} is followed by a word that needs a plural", () => {
    const wrong = Object.entries(english)
      .filter(([key]) => !NEVER_ONE.has(key))
      .flatMap(([key, text]) => [...text.matchAll(/\{count\}\s+([A-Za-z]+)\b(?!\(s\))/g)].filter((match) => !FITS_ANY_NUMBER.has(match[1]!.toLowerCase())).map(() => `${key}: ${fill(key, 1)}`));
    expect(wrong).toEqual([]);
  });
});
