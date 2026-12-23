// User-scope secret storage. <stateDir>/secrets/<name>.dpapi always exists for a stored secret and says where it is:
//   Windows: "dpapi:<base64>", DPAPI (CurrentUser) through PowerShell, so only this Windows user can decrypt it.
//   macOS:   "keychain:<service>", the value lives in the login Keychain as a generic password (via /usr/bin/security).
//   Elsewhere (Linux, CI): "plain:<value>" in a 0600 file.
// Values travel over stdin/stdout, never as command-line arguments, and are never logged.

import { resetAiKeyHealth } from "./ai-key-health.ts";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "./context.ts";
import { writeTextAtomic } from "./fsutil.ts";
import { BUNDLE_ID } from "./product.ts";
import { spawnHidden, spawnHiddenSync } from "./hidden-process.ts";

export type SecretName = "api-key" | "mcp-token" | "update-token" | "admin-key" | "database-password" | "private-server-password" | `brain-${string}`;

export function secretPath(ctx: Ctx, name: SecretName): string {
  return join(ctx.stateDir, "secrets", `${name}.dpapi`);
}

const isWindows = process.platform === "win32";
const isMac = process.platform === "darwin";

/** Where secrets are kept on this platform, for status texts. */
export const SECRET_STORE = isWindows ? "DPAPI" : isMac ? "Keychain" : "0600 file";

async function run(argv: string[], stdin: string, what: string): Promise<string> {
  const child = spawnHidden(argv, { stdin: new TextEncoder().encode(stdin), stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(`${what} failed: ${err.trim().split("\n")[0] || "unknown error"}`);
  return out;
}

const powershell = async (script: string, stdin: string) => (await run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], stdin, "DPAPI call")).trim();

const PROTECT =
  "Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); " +
  "$b=[Text.Encoding]::UTF8.GetBytes($v); " +
  "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT =
  "Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd().Trim(); " +
  "$b=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($v),$null,'CurrentUser'); " +
  "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($b))";

/** Keychain service name of a secret; the account is the state folder, so isolated (--home) runs never collide. */
export function keychainService(name: SecretName): string {
  return `${BUNDLE_ID}.${name}`;
}

/** `security -i` reads its commands from stdin: the value goes in as hex (-X), never on a command line. */
export function keychainAddCommand(service: string, account: string, value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex");
  return `add-generic-password -U -a ${JSON.stringify(account)} -s ${JSON.stringify(service)} -X ${hex}\n`;
}

async function keychainSet(ctx: Ctx, name: SecretName, value: string): Promise<void> {
  await run(["/usr/bin/security", "-i"], keychainAddCommand(keychainService(name), ctx.stateDir, value), "Keychain write");
}

async function keychainGet(ctx: Ctx, name: SecretName): Promise<string | null> {
  const child = spawnHidden(["/usr/bin/security", "find-generic-password", "-a", ctx.stateDir, "-s", keychainService(name), "-w"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  // Exit 44: no such item (deleted outside gbrain-dock).
  if ((await child.exited) !== 0) return null;
  return out.replace(/\r?\n$/, "");
}

const KEYCHAIN_ITEM_NOT_FOUND = 44; // exit code of `security` when there is nothing to delete

async function keychainDelete(ctx: Ctx, name: SecretName): Promise<number> {
  const child = spawnHidden(["/usr/bin/security", "delete-generic-password", "-a", ctx.stateDir, "-s", keychainService(name)], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  return child.exited;
}

/** Stored values that must never leave in an exported log or a feedback report. */
export async function maskedSecrets(ctx: Ctx): Promise<(string | null)[]> {
  const names: SecretName[] = ["api-key", "mcp-token", "update-token", "database-password", "private-server-password"];
  return Promise.all(names.map((name) => getSecret(ctx, name)));
}

export async function setSecret(ctx: Ctx, name: SecretName, value: string): Promise<void> {
  let payload: string;
  if (isWindows) payload = `dpapi:${await powershell(PROTECT, value)}`;
  else if (isMac && !ctx.isolated) {
    await keychainSet(ctx, name, value);
    payload = `keychain:${keychainService(name)}`;
  } else payload = `plain:${value}`;
  writeTextAtomic(secretPath(ctx, name), payload, { private: true });
  if (name === "api-key") resetAiKeyHealth();
}

export async function getSecret(ctx: Ctx, name: SecretName): Promise<string | null> {
  const file = secretPath(ctx, name);
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, "utf8").trim();
  if (raw.startsWith("plain:")) return raw.slice(6);
  if (raw.startsWith("dpapi:")) return isWindows ? powershell(UNPROTECT, raw.slice(6)) : null;
  if (raw.startsWith("keychain:")) return isMac ? keychainGet(ctx, name) : null;
  return null;
}

/** Same as getSecret for callers that cannot await: the environment of a child process is built synchronously. */
export function getSecretSync(ctx: Ctx, name: SecretName): string | null {
  const file = secretPath(ctx, name);
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, "utf8").trim();
  if (raw.startsWith("plain:")) return raw.slice(6);
  const read = (argv: string[], stdin: string) => {
    const child = spawnHiddenSync(argv, { stdin: new TextEncoder().encode(stdin), stdout: "pipe", stderr: "pipe" });
    return child.success ? (child.stdout?.toString() ?? "") : null;
  };
  if (raw.startsWith("dpapi:")) return isWindows ? (read(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", UNPROTECT], raw.slice(6))?.trim() ?? null) : null;
  if (raw.startsWith("keychain:") && isMac) {
    const found = read(["/usr/bin/security", "find-generic-password", "-a", ctx.stateDir, "-s", keychainService(name), "-w"], "");
    return found === null ? null : found.replace(/\n$/, "");
  }
  return null;
}

export function hasSecret(ctx: Pick<Ctx, "stateDir">, name: SecretName): boolean {
  return existsSync(secretPath(ctx as Ctx, name));
}

export function deleteSecret(ctx: Ctx, name: SecretName): void {
  const file = secretPath(ctx, name);
  if (isMac && existsSync(file) && readFileSync(file, "utf8").startsWith("keychain:")) void keychainDelete(ctx, name);
  rmSync(file, { force: true });
}

/** Asks the Keychain whether an item is there; the exit code tells a missing item from one it will not give. */
export type KeychainProbe = (ctx: Ctx, name: SecretName) => Promise<number>;

const probeKeychain: KeychainProbe = async (ctx, name) => {
  const child = spawnHidden(["/usr/bin/security", "find-generic-password", "-a", ctx.stateDir, "-s", keychainService(name)], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  return child.exited;
};

/** True only when the secret is certainly gone. A Keychain that refuses to answer is not a lost secret. */
export async function isSecretLost(ctx: Ctx, name: SecretName, probe: KeychainProbe = probeKeychain): Promise<boolean> {
  const file = secretPath(ctx, name);
  if (!existsSync(file)) return true;
  if (!isMac || !readFileSync(file, "utf8").startsWith("keychain:")) return false;
  return (await probe(ctx, name)) === KEYCHAIN_ITEM_NOT_FOUND;
}

/** Every stored secret of this state folder, Keychain items included: removing the folder alone leaves those behind. */
export async function deleteAllSecrets(ctx: Ctx, keep: readonly SecretName[] = []): Promise<void> {
  const folder = join(ctx.stateDir, "secrets");
  if (!existsSync(folder)) return;
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".dpapi"))) {
    const name = file.slice(0, -".dpapi".length) as SecretName;
    if (keep.includes(name)) continue;
    if (isMac && readFileSync(join(folder, file), "utf8").startsWith("keychain:")) {
      const exitCode = await keychainDelete(ctx, name);
      // A locked or refusing Keychain: the pointer stays with the item, so a second run can try again
      if (exitCode !== 0 && exitCode !== KEYCHAIN_ITEM_NOT_FOUND) throw new Error(`Keychain item ${keychainService(name)} could not be removed (exit ${exitCode})`);
    }
    rmSync(join(folder, file), { force: true });
  }
}
