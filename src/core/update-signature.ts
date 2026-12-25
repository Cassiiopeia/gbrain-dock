// Release signatures: the updater installs only a file signed by a release key that is built into the app.
// No config value, flag or request changes which keys are trusted.

import { createPublicKey, verify } from "node:crypto";
import { DockError } from "./contract.ts";
import { RELEASES_PAGE } from "./endpoints.ts";
import { fileSha256Stream } from "./feed.ts";

/** Ed25519 public keys (base64 SPKI DER): the current release key and the next one. Changing keys: docs/release.md. */
export const UPDATE_PUBLIC_KEYS: readonly string[] = [
  "MCowBQYDK2VwAyEAbYWjaviShLpPIEOmQIAlZGEKlUKQp0QlJCNlXMfT9eM=",
  "MCowBQYDK2VwAyEAgTKI8x+2bsJ/xBgU73NvFhtMRKllfK+VZ6x3f6k4tLI=",
];

export interface SignedRelease {
  /** The version that is about to be installed. */
  version: string;
  /** "<process.platform>-<process.arch>" of the file. */
  platform: string;
  signature?: string;
}

/** What a release signature covers. */
export const signedText = (version: string, platform: string, sha256: string): Buffer => Buffer.from(`gbrain-dock\n${version}\n${platform}\n${sha256}`);

const refusal = (code: "signature_missing" | "signature_invalid", why: string) =>
  new DockError(code, `the update was not installed: ${why}. The installed version stays; you can download the new one by hand from ${RELEASES_PAGE}`, RELEASES_PAGE);

/** Refused before anything is downloaded. */
export function assertHasSignature(release: SignedRelease): string {
  if (!release.signature) throw refusal("signature_missing", `latest.json has no signature for ${release.version} (${release.platform})`);
  return release.signature;
}

/** Checks the file on disk: its sha256 is computed here, never taken from latest.json. Every file the updater installs passes this. */
export async function assertSignedFile(path: string, release: SignedRelease, keys: readonly string[] = UPDATE_PUBLIC_KEYS): Promise<void> {
  const signature = Buffer.from(assertHasSignature(release), "base64");
  const text = signedText(release.version, release.platform, await fileSha256Stream(path));
  const isSigned = keys.some((key) => verify(null, text, createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" }), signature));
  if (!isSigned) throw refusal("signature_invalid", `the downloaded file does not match the release signature for ${release.version} (${release.platform})`);
}
