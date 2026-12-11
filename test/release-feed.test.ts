import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFeed } from "../scripts/release-feed.ts";
import { validateFeed } from "../src/core/feed.ts";

const dirs: string[] = [];
function dist(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "feed-"));
  dirs.push(dir);
  for (const [name, hash] of Object.entries(files)) {
    writeFileSync(join(dir, name), "binary");
    writeFileSync(join(dir, `${name}.sha256`), `${hash}  ${name}\n`);
  }
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const A = "a".repeat(64);
const B = "b".repeat(64);
const NOW = new Date("2026-01-02T03:04:05.000Z");

describe("release feed", () => {
  test("top-level url and sha256 are the Windows exe, platforms hold every published binary", () => {
    const dir = dist({ "gbrain-dock.exe": A, "GBrain-Dock-1.2.3-macos-arm64.dmg": B });
    const feed = buildFeed(dir, "1.2.3", "owner/repo", "stable", NOW);
    expect(feed.url).toBe("https://github.com/owner/repo/releases/download/v1.2.3/gbrain-dock.exe");
    expect(feed.sha256).toBe(A);
    expect(Object.keys(feed.platforms).sort()).toEqual(["darwin-arm64", "win32-x64"]);
    expect(feed.platforms["darwin-arm64"]).toEqual({ url: "https://github.com/owner/repo/releases/download/v1.2.3/GBrain-Dock-1.2.3-macos-arm64.dmg", sha256: B });
    expect(feed.publishedAt).toBe(NOW.toISOString());
  });

  test("the updater accepts what the generator writes", () => {
    const feed = buildFeed(dist({ "gbrain-dock.exe": A }), "1.2.3", "owner/repo", "beta", NOW);
    expect(validateFeed(JSON.parse(JSON.stringify(feed)))).toMatchObject({ version: "1.2.3", sha256: A, channel: "beta" });
  });

  test("a feed without the Windows exe or its hash is refused", () => {
    expect(() => buildFeed(dist({ "GBrain-Dock-1.2.3-macos-x64.dmg": B }), "1.2.3", "owner/repo", "stable", NOW)).toThrow("required");
  });
});
