// The management connection that turns admin mode on: the address in config.json, the key in the secret store. It is
// saved only after the server accepted the key; without it there is no admin mode.

import { writeDockConfig } from "../core/config-write.ts";
import { configPath, loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import type { AdminModeView } from "../core/contract-admin.ts";
import { DockError } from "../core/contract.ts";
import { readJsonObject, readText } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { deleteSecret, getSecret, hasSecret, secretPath, setSecret } from "../core/secrets.ts";
import type { FetchLike } from "../serve/probes.ts";
import type { AdminBackend } from "./backend.ts";
import { makeManagementApi } from "./management-api.ts";

const KEY_SECRET = "admin-key";

// Decrypting starts a process on Windows, and a status screen asks every few seconds: the last key is kept in memory
// for as long as the stored file stays the same.
let opened: { stored: string; key: string } | null = null;

async function readKey(ctx: Ctx): Promise<string | null> {
  const stored = `${ctx.stateDir}\n${readText(secretPath(ctx, KEY_SECRET))}`;
  if (opened?.stored === stored) return opened.key;
  const key = await getSecret(ctx, KEY_SECRET);
  opened = key ? { stored, key } : null;
  return key;
}

export function adminMode(ctx: Ctx): AdminModeView {
  const url = loadConfig(ctx.stateDir).management?.url ?? null;
  const enabled = !!url && hasSecret(ctx, KEY_SECRET);
  return { enabled, url: enabled ? url : null };
}

/** The server's base address; the address of its management page is accepted too. */
export function managementAddress(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    // Not an address at all: the user gets the same message as for a wrong one.
    throw new DockError("bad_request", m("admin.badUrl"));
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) throw new DockError("bad_request", m("admin.badUrl"));
  const path = parsed.pathname.replace(/\/+$/, "").replace(/(\/admin)?\/gbrain$/, "");
  return `${parsed.origin}${path}`;
}

function checkKey(input: string): string {
  const key = input.trim();
  // Anything else cannot be a header value, and the failure would quote the key.
  if (!/^[\x21-\x7e]+$/.test(key)) throw new DockError("bad_request", m("admin.needUrlAndKey"));
  return key;
}

function save(ctx: Ctx, management: { url: string } | null): void {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  if (read.state === "invalid") throw new DockError("config_invalid", `${file} is invalid: ${read.error}`);
  writeDockConfig(ctx, { ...(read.state === "ok" ? read.value : { version: 1 }), management });
}

export async function connectAdmin(ctx: Ctx, input: { url: string; key: string }, fetchFn?: FetchLike): Promise<AdminModeView> {
  if (!input.url.trim() || !input.key.trim()) throw new DockError("bad_request", m("admin.needUrlAndKey"));
  const url = managementAddress(input.url);
  const key = checkKey(input.key);
  // A wrong key or address is refused here, before anything is saved.
  await makeManagementApi(url, key, fetchFn).server();
  await setSecret(ctx, KEY_SECRET, key);
  save(ctx, { url });
  return adminMode(ctx);
}

export function disconnectAdmin(ctx: Ctx): AdminModeView {
  deleteSecret(ctx, KEY_SECRET);
  if (loadConfig(ctx.stateDir).management) save(ctx, null);
  return adminMode(ctx);
}

export async function openAdminBackend(ctx: Ctx, fetchFn?: FetchLike): Promise<AdminBackend> {
  const { url } = adminMode(ctx);
  const key = url ? await readKey(ctx) : null;
  if (!url || !key) throw new DockError("admin_off", m("admin.off"), "gbrain-dock admin connect --url <address> --key-stdin --apply");
  return makeManagementApi(url, key, fetchFn);
}
