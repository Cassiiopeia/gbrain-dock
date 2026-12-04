// Write dist/latest.json for a GitHub Release: bun scripts/release-feed.ts <version> [owner/repo] [channel]
// The update URL points at the immutable release tag (releases/download/v<version>/...), never at "latest".
// The Windows exe is what `gbrain-dock update --apply` installs; the dmg entries are informational (macOS updates by dmg).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GITHUB_REPO } from "../src/core/product.ts";

const [version, repo = GITHUB_REPO, channel = "stable"] = process.argv.slice(2);
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("usage: bun scripts/release-feed.ts <x.y.z> [owner/repo] [channel]");
  process.exit(2);
}
const dist = join(import.meta.dir, "..", "dist");
const download = (file: string) => `https://github.com/${repo}/releases/download/v${version}/${file}`;
const shaOf = (file: string) => readFileSync(join(dist, `${file}.sha256`), "utf8").trim().split(/\s+/)[0];

const assets: Record<string, { url: string; sha256: string }> = {};
for (const file of readdirSync(dist)) {
  if (!file.endsWith(".sha256")) continue;
  const name = file.slice(0, -".sha256".length);
  if (existsSync(join(dist, name))) assets[name] = { url: download(name), sha256: shaOf(name) };
}
const exe = "gbrain-dock.exe";
if (!assets[exe]) throw new Error(`dist/${exe} and dist/${exe}.sha256 are required`);
const feed = { version, url: assets[exe].url, sha256: assets[exe].sha256, channel, publishedAt: new Date().toISOString(), assets };
writeFileSync(join(dist, "latest.json"), JSON.stringify(feed, null, 2) + "\n");
console.log(JSON.stringify(feed));
