// Write dist/latest.json for a GitHub Release, each file signed with UPDATE_SIGNING_KEY (Ed25519, PKCS8 PEM):
//   bun scripts/release-feed.ts <x.y.z> [owner/repo] [channel] [--dist <dir>] [--dry-run]
// --dry-run prints the feed without writing it (unsigned when UPDATE_SIGNING_KEY is not set); --dist reads the assets from another folder (default: dist).
// The update URL points at the immutable release tag (releases/download/v<version>/...), never at "latest".
// `url` and `sha256` at the top are the Windows exe: the in-place update (`gbrain-dock update --apply`) installs it.
// `platforms` lists every published binary under its `<process.platform>-<process.arch>` key, so a client picks
// its own file; the macOS entries are the dmg files the app replaces itself from (or a person installs).
import { createPrivateKey, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileSha256Stream, validateFeed, type FeedAsset } from "../src/core/feed.ts";
import { CLI_NAME, DISPLAY_NAME, GITHUB_REPO, exeName } from "../src/core/product.ts";
import { assertSignedFile, signedText, UPDATE_PUBLIC_KEYS } from "../src/core/update-signature.ts";

export interface FeedFile {
  version: string;
  url: string;
  sha256: string;
  channel: string;
  publishedAt: string;
  platforms: Record<string, FeedAsset>;
  signature?: string;
}

export interface Signing {
  privateKey: string;
  /** What installed apps trust; publishing stops when the private key does not belong to one of them. */
  publicKeys?: readonly string[];
}

/** Signs one published file and checks the result the way the updater will. */
async function signFile(path: string, version: string, platform: string, sha256: string, signing: Signing): Promise<string> {
  const actual = await fileSha256Stream(path);
  if (actual !== sha256) throw new Error(`${path} has sha256 ${actual}, its .sha256 file says ${sha256}`);
  const signature = sign(null, signedText(version, platform, actual), createPrivateKey(signing.privateKey)).toString("base64");
  await assertSignedFile(path, { version, platform, signature }, signing.publicKeys ?? UPDATE_PUBLIC_KEYS);
  return signature;
}

/** Published binary file names per platform key for a version; the Windows exe is required, the others optional. */
export function platformFiles(version: string): Record<string, string> {
  return {
    "win32-x64": exeName("win32"),
    "darwin-arm64": `${DISPLAY_NAME}-${version}-macos-arm64.dmg`,
    "darwin-x64": `${DISPLAY_NAME}-${version}-macos-x64.dmg`,
  };
}

/** latest.json content from the `<file>.sha256` files in `dist`; throws when the Windows exe or its hash is missing. */
export async function buildFeed(dist: string, version: string, repo: string, channel: string, now: Date, signing?: Signing): Promise<FeedFile> {
  const download = (file: string) => `https://github.com/${repo}/releases/download/v${version}/${file}`;
  const platforms: Record<string, FeedAsset> = {};
  for (const [key, file] of Object.entries(platformFiles(version))) {
    const hashFile = join(dist, `${file}.sha256`);
    if (!existsSync(join(dist, file)) || !existsSync(hashFile)) continue;
    const sha256 = readFileSync(hashFile, "utf8").trim().split(/\s+/)[0];
    platforms[key] = { url: download(file), sha256, ...(signing ? { signature: await signFile(join(dist, file), version, key, sha256, signing) } : {}) };
  }
  const windows = platforms["win32-x64"];
  if (!windows) throw new Error(`${join(dist, exeName("win32"))} and its .sha256 file are required`);
  const feed: FeedFile = { version, url: windows.url, sha256: windows.sha256, channel, publishedAt: now.toISOString(), platforms, ...(windows.signature ? { signature: windows.signature } : {}) };
  validateFeed(feed);
  return feed;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  const distFlag = argv.indexOf("--dist");
  const dist = distFlag >= 0 ? argv[distFlag + 1] : join(import.meta.dir, "..", "dist");
  const positional = argv.filter((arg, index) => !arg.startsWith("--") && !(distFlag >= 0 && index === distFlag + 1));
  const [version, repo = GITHUB_REPO, channel = "stable"] = positional;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version) || !dist) {
    console.error(`usage: bun scripts/release-feed.ts <x.y.z> [owner/repo] [channel] [--dist <dir>] [--dry-run]  (${CLI_NAME} release feed)`);
    process.exit(2);
  }
  const privateKey = process.env.UPDATE_SIGNING_KEY;
  if (!privateKey && !dryRun) {
    console.error("UPDATE_SIGNING_KEY is not set: installed apps refuse an unsigned release");
    process.exit(1);
  }
  const feed = await buildFeed(dist, version, repo, channel, new Date(), privateKey ? { privateKey } : undefined);
  if (!dryRun) writeFileSync(join(dist, "latest.json"), JSON.stringify(feed, null, 2) + "\n");
  console.log(JSON.stringify(feed, null, 2));
}
