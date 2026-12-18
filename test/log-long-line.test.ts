// A very long line in a log (a dumped JSON body, a stack of one line): the tail and the viewer keep it whole, so a piece
// of it is never read as a line of its own. Nothing in gbrain-dock turns log text into a health state.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseTagged } from "../src/logs/parse.ts";
import { readChain } from "../src/logs/reader.ts";
import { tailFile } from "../src/serve/runtime.ts";

const dir = mkdtempSync(join(tmpdir(), "dock-longline-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const BEFORE = "2026-12-18T01:00:00.000Z [gbrain] server ready";
const AFTER = "2026-12-18T01:00:02.000Z [gbrain] search ok";
// About 3 MB: more than 45 reading blocks of 64 KB, with the words a health check could mistake for a state in the middle
const MIDDLE = 'recovery_required "physical_root_directory_changed" ';
const LONG_BODY = `${"x".repeat(1_500_000)}${MIDDLE}${"y".repeat(1_500_000)}`;
const LONG = `2026-12-18T01:00:01.000Z [gbrain] dump ${LONG_BODY}`;

function writeLog(): string {
  const path = join(dir, "gbrain-server.log");
  writeFileSync(path, [BEFORE, LONG, AFTER, ""].join("\n"));
  return path;
}

test("the tail returns whole lines: the long line is never cut at its start", () => {
  const path = writeLog();
  expect(tailFile(path, 3)).toEqual([BEFORE, LONG, AFTER]);
  expect(tailFile(path, 1)).toEqual([AFTER]);
  expect(tailFile(path, 2)).toEqual([LONG, AFTER]);
});

test("the viewer reads the long line as one entry of the right time, cut to a readable length, newest first", () => {
  const path = writeLog();
  const ref = { path, id: "t", size: statSync(path).size, mtimeMs: 0 };
  const startedAt = performance.now();
  const entries = [...readChain({ source: "gbrain", chain: [ref], parser: parseTagged, direction: "desc" })].map((read) => read.entry);
  expect(performance.now() - startedAt).toBeLessThan(5000);
  expect(entries).toHaveLength(3);
  expect(entries.map((entry) => entry.message.split(" ")[0])).toEqual(["search", "dump", "server"]);
  expect(entries[1].message.length).toBeLessThan(8100);
  expect(entries[1].tag).toBe("gbrain");
  // No fragment of the long line became an entry of its own
  expect(entries.filter((entry) => entry.message.includes("physical_root_directory_changed"))).toHaveLength(0);
});
