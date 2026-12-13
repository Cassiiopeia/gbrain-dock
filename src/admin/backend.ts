// The one way admin mode reaches a server. Today: the server's management API (management-api.ts). "This PC is the
// server" and gbrain's own admin API (the cookie login of src/brains/admin.ts) can be further implementations; the
// engine API and the CLI only know this interface.

import type { IssuedKey, KeyScope, Member, MemberKey, MemberList, ServerConfigView, ServerStatus, ServiceAction, TeamCreation, TeamStore, TokenList, UnrecordedToken } from "../core/contract-admin.ts";

/** The store every server has; team stores are named by their project. */
export const PERSONAL_STORE = "personal";

export interface MemberFields {
  displayName: string;
  contact: string;
  memo: string;
}

export interface AdminBackend {
  server(): Promise<{ status: ServerStatus; config: ServerConfigView }>;
  control(action: ServiceAction): Promise<{ summary: string }>;
  /** A one-time address that signs in to gbrain's own admin screen. */
  dashboard(): Promise<{ url: string }>;
  logs(lines: number): Promise<string[]>;

  teams(): Promise<TeamStore[]>;
  createTeam(project: string, writerPassword: string): Promise<TeamCreation>;
  restartTeam(project: string): Promise<{ summary: string }>;
  teamLogs(project: string, lines: number): Promise<string[]>;

  tokens(store: string): Promise<TokenList>;
  createToken(store: string, name: string, scope: KeyScope): Promise<IssuedKey>;
  revokeToken(store: string, id: string): Promise<void>;

  members(): Promise<MemberList>;
  addMember(handle: string, fields: MemberFields): Promise<Member>;
  editMember(id: string, fields: MemberFields): Promise<Member>;
  /** Ends the membership and revokes every key of the person. */
  endMember(id: string): Promise<{ revokedKeys: number }>;

  memberKeys(memberId: string): Promise<MemberKey[]>;
  unrecordedTokens(store: string): Promise<UnrecordedToken[]>;
  issueMemberKey(memberId: string, store: string, name: string, scope: KeyScope): Promise<IssuedKey>;
  linkToken(memberId: string, store: string, tokenId: string): Promise<void>;
  /** The server asks for the admin key again before it shows a key. */
  revealKey(keyId: string, adminKey: string): Promise<IssuedKey>;
  revokeMemberKey(keyId: string): Promise<void>;
}
