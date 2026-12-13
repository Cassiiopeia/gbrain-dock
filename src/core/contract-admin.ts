// Admin mode: what the person who runs a shared gbrain server sees and changes. It exists only when a management
// connection is configured (src/admin/connection.ts). No shape here carries a database password.

import type { EngineRoute } from "./contract.ts";

export interface AdminModeView {
  enabled: boolean;
  url: string | null;
}

export type ServiceAction = "start" | "stop" | "restart";

/** read: search and read only; read_write: also saves memories. */
export type KeyScope = "read" | "read_write";

export interface ServerStatus {
  /** Service state code of the server's OS: running, stopped, start_pending, stop_pending, not_installed, unknown. */
  state: string;
  running: boolean;
  healthy: boolean;
  version: string | null;
  installedVersion: string | null;
  restartPending: boolean;
  serviceName: string | null;
}

export interface ServerConfigView {
  /** The server could not read its own settings file: the fields below are empty. */
  unreadable: boolean;
  engine: string | null;
  database: { host: string; port: number | null; name: string; user: string } | null;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  internalUrl: string | null;
  adminTokenReady: boolean;
}

export interface TeamStore {
  project: string;
  serviceName: string;
  state: string;
  running: boolean;
  healthy: boolean;
  mcpUrl: string;
  mcpServerName: string;
  port: number | null;
  databaseName: string;
  writerRole: string;
}

export interface TeamCreation {
  /** false: it stopped half way; creating the same project again continues. */
  created: boolean;
  project: string;
  /** Step name to result word, as the server reports them. */
  steps: Record<string, string>;
  /** Connection address of a new write account, with its password. Shown once, also when creation stopped half way. */
  writerConnectionUrl: string | null;
  error: string | null;
}

export interface DeviceToken {
  id: string;
  name: string;
  scopes: string[];
  active: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
}

export interface TokenList {
  store: string;
  isTeam: boolean;
  mcpUrl: string;
  mcpServerName: string;
  defaultScope: KeyScope;
  tokens: DeviceToken[];
}

/** A new or revealed key: `secret` is the only place its value appears. */
export interface IssuedKey {
  name: string;
  scopes: string[];
  secret: string;
  mcpUrl: string;
  mcpServerName: string;
  isTeam: boolean;
  /** Seconds after which a screen hides a revealed key; null for a new one. */
  hideAfterSeconds: number | null;
}

export interface Member {
  id: string;
  handle: string;
  displayName: string;
  contact: string;
  memo: string;
  active: boolean;
  owner: boolean;
  activeKeyCount: number;
  stores: string[];
}

export interface MemberList {
  /** false: the server has no passphrase to keep keys with, so it cannot issue member keys. */
  canIssueKeys: boolean;
  members: Member[];
}

export interface MemberKey {
  id: string;
  name: string;
  store: string;
  scopes: string[];
  issuedAt: string | null;
  lastUsedAt: string | null;
  revoked: boolean;
  /** What gbrain says now: active, revoked, missing, unknown. */
  liveStatus: string;
  /** false for a linked existing token: its value cannot be shown again. */
  canReveal: boolean;
}

export interface UnrecordedToken {
  id: string;
  name: string;
  createdAt: string | null;
}

export const ADMIN_ROUTES: EngineRoute[] = [
  { method: "GET", path: "/api/v1/admin", cli: "gbrain-dock admin", data: "AdminModeView" },
  { method: "POST", path: "/api/v1/admin/connect", cli: "gbrain-dock admin connect --url u --key-stdin --apply", body: "{ url: string; key: string }", data: "AdminModeView" },
  { method: "POST", path: "/api/v1/admin/disconnect", cli: "gbrain-dock admin disconnect --apply", data: "AdminModeView" },
  { method: "GET", path: "/api/v1/admin/server", cli: "gbrain-dock admin server", data: "ServerStatus" },
  { method: "GET", path: "/api/v1/admin/config", cli: "gbrain-dock admin config", data: "ServerConfigView" },
  { method: "POST", path: "/api/v1/admin/server/control", cli: "gbrain-dock admin server <start|stop|restart> --apply", body: "{ action: ServiceAction }", data: "{ summary: string }" },
  { method: "POST", path: "/api/v1/admin/server/dashboard", cli: "gbrain-dock admin server dashboard", data: "{ url: string }" },
  { method: "GET", path: "/api/v1/admin/server/logs", cli: "gbrain-dock admin server logs [--lines n]", body: "?lines", data: "{ lines: string[] }" },
  { method: "GET", path: "/api/v1/admin/teams", cli: "gbrain-dock admin team list", data: "{ teams: TeamStore[] }" },
  { method: "POST", path: "/api/v1/admin/teams", cli: "gbrain-dock admin team create --project p [--writer-password-stdin] --apply", body: "{ project: string; writerPassword?: string }", data: "TeamCreation" },
  { method: "POST", path: "/api/v1/admin/teams/restart", cli: "gbrain-dock admin team restart --project p --apply", body: "{ project: string }", data: "{ summary: string }" },
  { method: "GET", path: "/api/v1/admin/teams/logs", cli: "gbrain-dock admin team logs --project p", body: "?project&lines", data: "{ lines: string[] }" },
  { method: "GET", path: "/api/v1/admin/tokens", cli: "gbrain-dock admin token list [--store s]", body: "?store", data: "TokenList" },
  { method: "POST", path: "/api/v1/admin/tokens", cli: "gbrain-dock admin token create --name n [--store s] [--scope read|read-write] --apply", body: "{ store?: string; name: string; scope?: KeyScope }", data: "IssuedKey" },
  { method: "POST", path: "/api/v1/admin/tokens/revoke", cli: "gbrain-dock admin token revoke --id x [--store s] --apply", body: "{ store?: string; id: string }", data: "{ revoked: string }" },
  { method: "GET", path: "/api/v1/admin/members", cli: "gbrain-dock admin member list", data: "MemberList" },
  { method: "POST", path: "/api/v1/admin/members", cli: "gbrain-dock admin member add --handle h --display-name n --apply", body: "{ handle: string; displayName: string; contact?: string; memo?: string }", data: "Member" },
  { method: "POST", path: "/api/v1/admin/members/edit", cli: "gbrain-dock admin member edit --member m [--display-name n] --apply", body: "{ memberId: string; displayName?: string; contact?: string; memo?: string }", data: "Member" },
  { method: "POST", path: "/api/v1/admin/members/end", cli: "gbrain-dock admin member end --member m --apply", body: "{ memberId: string }", data: "{ revokedKeys: number }" },
  { method: "GET", path: "/api/v1/admin/keys", cli: "gbrain-dock admin key list --member m", body: "?memberId", data: "{ keys: MemberKey[] }" },
  { method: "GET", path: "/api/v1/admin/keys/unrecorded", cli: "gbrain-dock admin key unrecorded [--store s]", body: "?store", data: "{ tokens: UnrecordedToken[] }" },
  { method: "POST", path: "/api/v1/admin/keys", cli: "gbrain-dock admin key issue --member m --name n [--store s] [--scope read|read-write] --apply", body: "{ memberId: string; store?: string; name: string; scope?: KeyScope }", data: "IssuedKey" },
  { method: "POST", path: "/api/v1/admin/keys/link", cli: "gbrain-dock admin key link --member m --token-id t [--store s] --apply", body: "{ memberId: string; store?: string; tokenId: string }", data: "{ linked: string }" },
  { method: "POST", path: "/api/v1/admin/keys/reveal", cli: "gbrain-dock admin key reveal --id k --key-stdin", body: "{ keyId: string; adminKey: string }", data: "IssuedKey" },
  { method: "POST", path: "/api/v1/admin/keys/revoke", cli: "gbrain-dock admin key revoke --id k --apply", body: "{ keyId: string }", data: "{ revoked: string }" },
];
