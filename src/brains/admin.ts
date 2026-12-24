// Members and access keys of a team brain, through the admin API of its gbrain server (`gbrain serve --http`). It needs
// that server's admin token, stored only on the PC of whoever manages it. A project is a gbrain source. A key reads the
// projects it is given and writes to at most one of them; gbrain cannot change a key's grant, so a change is a new key.

import { recordEvent } from "../core/action-log.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import { getSecret } from "../core/secrets.ts";
import type { FetchLike } from "../serve/probes.ts";
import { adminName, findBrain } from "./brains.ts";

export interface Project {
  id: string;
  name: string;
}

export interface AccessKey {
  id: string;
  /** The person (or device) the key was issued to. */
  name: string;
  /** Project ids the key reads; "default" when it was issued without any (it reads every shared project). */
  projects: string[] | "default";
  /** The project the key may write to, null for a read-only key. */
  write: string | null;
  lastUsedAt: string | null;
}

export interface Access {
  projects: Project[];
  keys: AccessKey[];
}

export interface KeyRequest {
  name: string;
  /** Projects to read. */
  read: string[];
  /** Project to write to (also read), or null. */
  write: string | null;
}

type Row = Record<string, unknown>;
type Call = <T>(path: string, body?: unknown) => Promise<T>;

async function signIn(ctx: Ctx, id: string, fetchFn: FetchLike): Promise<Call> {
  const brain = findBrain(ctx, id);
  const token = await getSecret(ctx, adminName(id));
  if (!token) throw new DockError("bad_request", m("brains.noAdminKey"));
  return adminSession(brain.url, token, fetchFn);
}

export async function adminSession(url: string, token: string, fetchFn: FetchLike = fetch): Promise<Call> {
  const base = url.replace(/\/mcp$/, "");
  const send = async (path: string, init: RequestInit) => {
    let response: Response;
    try {
      response = await fetchFn(`${base}${path}`, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      throw new DockError("brain_unreachable", m("brains.unreachable", { error: errorMessage(error) }));
    }
    const body = (await response.json().catch(() => null)) as Row | null;
    if (!response.ok) throw new DockError("brain_refused", m("brains.refused", { error: String(body?.message ?? body?.error ?? `HTTP ${response.status}`) }));
    return { response, body: body as unknown };
  };
  const login = await send("/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  const cookie = (login.response.headers.get("set-cookie") ?? "").split(";")[0];
  return async <T>(path: string, body?: unknown) =>
    (await send(path, body === undefined ? { headers: { cookie } } : { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) })).body as T;
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

function toKey(row: Row): AccessKey {
  const sources = row.sources === "default" ? "default" : list(row.sources);
  const canWrite = list(row.scopes).includes("write");
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    projects: sources,
    // gbrain writes to the first source of a key.
    write: canWrite ? (sources === "default" ? "default" : (sources[0] ?? null)) : null,
    lastUsedAt: typeof row.last_used_at === "string" ? row.last_used_at : null,
  };
}

async function read(call: Call): Promise<Access> {
  const projects = (await call<Row[]>("/admin/api/sources")).map((row) => ({ id: String(row.id), name: String(row.name ?? row.id) }));
  const keys = (await call<Row[]>("/admin/api/api-keys")).filter((row) => row.status === "active").map(toKey);
  return { projects, keys };
}

export async function readAccess(ctx: Ctx, id: string, fetchFn: FetchLike = fetch): Promise<Access> {
  return read(await signIn(ctx, id, fetchFn));
}

async function mint(call: Call, request: KeyRequest): Promise<{ id: string; key: string }> {
  const name = String(request.name ?? "").trim();
  const sources = [...new Set([...(request.write ? [request.write] : []), ...list(request.read)])];
  if (!name || !sources.length) throw new DockError("bad_request", m("brains.needNameAndProject"));
  const minted = await call<{ id: string; token: string }>("/admin/api/api-keys", { name, sources, scopes: request.write ? ["read", "write"] : ["read"] });
  return { id: minted.id, key: minted.token };
}

/** A key for the owner of a server who has only its admin token: reads every project, writes to the shared one. */
export async function ownKey(call: Call, name: string): Promise<string> {
  const ids = (await read(call)).projects.map((project) => project.id);
  return (await mint(call, { name, read: ids, write: ids.includes("common") ? "common" : (ids[0] ?? null) })).key;
}

/** The key is returned once; gbrain cannot show it again. */
export async function issueKey(ctx: Ctx, id: string, request: KeyRequest, fetchFn: FetchLike = fetch): Promise<{ id: string; key: string }> {
  const minted = await mint(await signIn(ctx, id, fetchFn), request);
  recordEvent(ctx, "team", `key issued brain=${id} keyId=${minted.id}`);
  return minted;
}

export async function revokeKey(ctx: Ctx, id: string, keyId: string, fetchFn: FetchLike = fetch): Promise<void> {
  const call = await signIn(ctx, id, fetchFn);
  await call("/admin/api/api-keys/revoke", { id: keyId });
  recordEvent(ctx, "team", `key revoked brain=${id} keyId=${keyId}`);
}

/** New permissions for a person: the new key is issued first, so a failure leaves the old one working. */
export async function replaceKey(ctx: Ctx, id: string, keyId: string, request: KeyRequest, fetchFn: FetchLike = fetch): Promise<{ id: string; key: string }> {
  const call = await signIn(ctx, id, fetchFn);
  const minted = await mint(call, request);
  recordEvent(ctx, "team", `key issued brain=${id} keyId=${minted.id} replaces=${keyId}`);
  await call("/admin/api/api-keys/revoke", { id: keyId });
  recordEvent(ctx, "team", `key revoked brain=${id} keyId=${keyId}`);
  return minted;
}
