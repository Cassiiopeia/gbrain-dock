import { expect, test } from "bun:test";
import { findBlock, markers, normalizeBody, removeBlock, upsertBlock } from "../src/core/blocks.ts";

test("markers builds html and hash delimiters", () => {
  expect(markers("demo", "html")).toEqual({
    begin: "<!-- gbrain-dock:demo:begin -->",
    end: "<!-- gbrain-dock:demo:end -->",
  });
  expect(markers("demo", "hash")).toEqual({
    begin: "# >>> gbrain-dock:demo >>>",
    end: "# <<< gbrain-dock:demo <<<",
  });
});

test("upsertBlock inserts into an empty file and removeBlock returns empty", () => {
  const inserted = upsertBlock("", "demo", "html", "body");
  expect(inserted).toBe("<!-- gbrain-dock:demo:begin -->\nbody\n<!-- gbrain-dock:demo:end -->\n");
  expect(removeBlock(inserted, "demo", "html")).toBe("");
});

test("upsertBlock inserts, replaces, and removeBlock removes for html and hash", () => {
  for (const style of ["html", "hash"] as const) {
    const initial = upsertBlock("hello", "demo", style, "first");
    const { begin, end } = markers("demo", style);
    expect(initial).toBe(`hello\n\n${begin}\nfirst\n${end}\n`);
    expect(findBlock(initial, "demo", style)).toEqual({
      start: "hello\n\n".length,
      end: `hello\n\n${begin}\nfirst\n${end}`.length,
      body: "first",
    });

    const replaced = upsertBlock(initial, "demo", style, "second\nline");
    expect(replaced).toBe(`hello\n\n${begin}\nsecond\nline\n${end}\n`);
    expect(findBlock(replaced, "demo", style)?.body).toBe("second\nline");

    expect(removeBlock(replaced, "demo", style)).toBe("hello\n");
  }
});

test("upsertBlock preserves CRLF line endings inside the inserted block", () => {
  const updated = upsertBlock("x\r\n", "demo", "hash", "line1\nline2");
  expect(updated).toBe("x\r\n\r\n# >>> gbrain-dock:demo >>>\r\nline1\r\nline2\r\n# <<< gbrain-dock:demo <<<\r\n");
  expect(findBlock(updated, "demo", "hash")?.body).toBe("line1\r\nline2");
  expect(removeBlock(updated, "demo", "hash")).toBe("x\r\n");
});

test("findBlock returns null when end marker is missing", () => {
  const { begin } = markers("demo", "html");
  expect(findBlock(`${begin}\norphan body\n`, "demo", "html")).toBeNull();
  expect(removeBlock(`${begin}\norphan body\n`, "demo", "html")).toBe(`${begin}\norphan body\n`);
});

test("prefix ids like a and a-b do not collide", () => {
  let text = upsertBlock("# Header\n", "a", "hash", "body-a");
  text = upsertBlock(text, "a-b", "hash", "body-a-b");

  expect(findBlock(text, "a", "hash")?.body).toBe("body-a");
  expect(findBlock(text, "a-b", "hash")?.body).toBe("body-a-b");

  const updated = upsertBlock(text, "a", "hash", "body-a-2");
  expect(findBlock(updated, "a", "hash")?.body).toBe("body-a-2");
  expect(findBlock(updated, "a-b", "hash")?.body).toBe("body-a-b");

  const removed = removeBlock(updated, "a", "hash");
  expect(findBlock(removed, "a", "hash")).toBeNull();
  expect(findBlock(removed, "a-b", "hash")?.body).toBe("body-a-b");
});

test("normalizeBody ignores CRLF, trailing spaces, and outer whitespace", () => {
  const lf = "  line 1\nline 2\n\nline 3  ";
  const crlfWithSpaces = "\r\n  line 1   \t\r\nline 2  \r\n\r\nline 3\t \r\n";
  expect(normalizeBody(crlfWithSpaces)).toBe(normalizeBody(lf));
});
