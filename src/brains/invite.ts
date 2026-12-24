// Team invite file: one small JSON a manager hands to a teammate (store name, address, access key). The admin token is
// never part of it. The key is a secret while the file exists; after accepting, it lives only in the secret store.

import { recordEvent } from "../core/action-log.ts";
import { hostname } from "node:os";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import type { FetchLike } from "../serve/probes.ts";
import { issueKey, readAccess, revokeKey } from "./admin.ts";
import { connectBrain, findBrain, mcpAddress, type BrainView } from "./brains.ts";

export const INVITE_KIND = "gbrain-dock-invite";
export const INVITE_VERSION = 1;
/** A real invite is a few hundred characters; anything far larger is some other file. */
const MAX_INVITE_CHARS = 16_384;

export interface Invite {
  kind: typeof INVITE_KIND;
  version: typeof INVITE_VERSION;
  name: string;
  url: string;
  key: string;
}

export interface InviteRequest {
  /** The person or device the new key is for, as the server's key list shows it. */
  person: string;
  /** Projects to read; all of them when not given. */
  read?: string[];
  /** Project the teammate may write to; read-only when not given. */
  write?: string | null;
}

export interface CreatedInvite {
  keyId: string;
  fileName: string;
  /** The file content. It holds the access key: hand it to the teammate only, never log it. */
  text: string;
  notice: string;
}

/** Issues a new key on a team brain this PC manages and wraps it in an invite. */
export async function createInvite(ctx: Ctx, brainId: string, request: InviteRequest, fetchFn: FetchLike = fetch): Promise<CreatedInvite> {
  const brain = findBrain(ctx, brainId);
  const person = String(request.person ?? "").trim();
  if (!person) throw new DockError("bad_request", m("invite.needPerson"));
  const write = request.write || null;
  const read = request.read?.length ? request.read : (await readAccess(ctx, brainId, fetchFn)).projects.map((project) => project.id);
  const issued = await issueKey(ctx, brainId, { name: person, read, write }, fetchFn);
  const invite: Invite = { kind: INVITE_KIND, version: INVITE_VERSION, name: brain.name, url: brain.url, key: issued.key };
  recordEvent(ctx, "team", `invite created brain=${brainId} keyId=${issued.id}`);
  return { keyId: issued.id, fileName: `${brain.id}-invite.json`, text: `${JSON.stringify(invite, null, 2)}\n`, notice: m("invite.containsKey") };
}

/** Takes back the key of an invite that could not be delivered. */
export const cancelInvite = (ctx: Ctx, brainId: string, keyId: string, fetchFn: FetchLike = fetch) => revokeKey(ctx, brainId, keyId, fetchFn);

const bad = (key: string) => new DockError("bad_invite", m(key));

export function parseInvite(text: unknown): Invite {
  if (typeof text !== "string" || !text.trim() || text.length > MAX_INVITE_CHARS) throw bad("invite.notInvite");
  let value: Record<string, unknown> | null;
  try {
    value = JSON.parse(text.replace(/^﻿/, "")) as Record<string, unknown> | null;
  } catch {
    // The parser's own message would quote the text, which may hold the key.
    throw bad("invite.notInvite");
  }
  if (!value || typeof value !== "object" || value.kind !== INVITE_KIND) throw bad("invite.notInvite");
  if (value.version !== INVITE_VERSION) throw bad("invite.version");
  const field = (name: string) => (typeof value[name] === "string" ? (value[name] as string).trim() : "");
  const [name, url, key] = [field("name"), field("url"), field("key")];
  if (!name || !url || !key || /\s/.test(key)) throw bad("invite.incomplete");
  return { kind: INVITE_KIND, version: INVITE_VERSION, name, url: mcpAddress(url), key };
}

/** Connects the store of an invite. Nothing is saved unless the server answers with its key. */
export async function acceptInvite(ctx: Ctx, text: unknown, opts: { device?: string; fetch?: FetchLike } = {}): Promise<BrainView> {
  const invite = parseInvite(text);
  const device = String(opts.device ?? "").trim().slice(0, 60) || hostname();
  try {
    const joined = await connectBrain(ctx, { name: invite.name, url: invite.url, key: invite.key, device }, opts.fetch);
    recordEvent(ctx, "team", `invite accepted brain=${joined.id}`);
    return joined;
  } catch (error) {
    // Both paths throw: a refused key is explained as a dead invite.
    if (error instanceof DockError && error.code === "brain_refused") throw new DockError("invite_refused", m("invite.refused"));
    throw error;
  }
}
