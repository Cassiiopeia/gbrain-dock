// Every admin operation once: its input checks and what it does. The engine API (serve/api-admin.ts) and the CLI
// (commands/admin.ts) both run these, so they refuse the same things.

import type { KeyScope, ServiceAction } from "../core/contract-admin.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { PERSONAL_STORE, type AdminBackend, type MemberFields } from "./backend.ts";

export type AdminInput = Record<string, unknown>;

/** A checked operation: `plan` says what a change would do, `run` does it. */
export interface Prepared {
  plan?: () => Promise<Record<string, unknown>>;
  run: () => Promise<unknown>;
}

export interface Operation {
  /** Changes something on the server: the CLI only plans it without --apply. */
  change: boolean;
  prepare: (backend: AdminBackend, input: AdminInput) => Prepared;
}

const LOG_LINES = 200;
const MAX_LOG_LINES = 2000;

// An id goes into a request path: no slashes and no dot segments.
const ID = /^(?!\.+$)[A-Za-z0-9._-]{1,100}$/;
// The same name rules as the server's own page.
const KEY_NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;
const PROJECT = /^[a-z][a-z0-9]{1,19}$/;
const HANDLE = /^[a-z][a-z0-9-]{1,39}$/;

const text = (input: AdminInput, field: string) => (typeof input[field] === "string" ? (input[field] as string).trim() : "");
const invalid = (field: string, pattern: string) => new DockError("bad_request", m("admin.badField", { field, pattern }));

function matching(input: AdminInput, field: string, pattern: RegExp, fallback = ""): string {
  const value = text(input, field) || fallback;
  if (!pattern.test(value)) throw invalid(field, pattern.source);
  return value;
}

const store = (input: AdminInput) => matching(input, "store", ID, PERSONAL_STORE);

function scope(input: AdminInput, fallback: KeyScope): KeyScope {
  const value = text(input, "scope").replace("-", "_") || fallback;
  if (value !== "read" && value !== "read_write") throw invalid("scope", "read|read-write");
  return value;
}

const lines = (input: AdminInput) => Math.min(Math.max(Math.trunc(Number(input.lines)) || LOG_LINES, 1), MAX_LOG_LINES);

function memberFields(input: AdminInput, current?: MemberFields): MemberFields {
  const pick = (field: keyof MemberFields, max: number) => {
    const value = typeof input[field] === "string" ? text(input, field) : (current?.[field] ?? "");
    if (value.length > max) throw invalid(field, `.{0,${max}}`);
    return value;
  };
  const fields = { displayName: pick("displayName", 100), contact: pick("contact", 200), memo: pick("memo", 500) };
  if (!fields.displayName) throw invalid("displayName", ".{1,100}");
  return fields;
}

async function findMember(backend: AdminBackend, id: string) {
  const member = (await backend.members()).members.find((entry) => entry.id === id);
  if (!member) throw new DockError("not_found", m("admin.unknownMember", { id }));
  return member;
}

const read = (run: (backend: AdminBackend, input: AdminInput) => Promise<unknown>): Operation => ({ change: false, prepare: (backend, input) => ({ run: () => run(backend, input) }) });
const change = (prepare: Operation["prepare"]): Operation => ({ change: true, prepare });
/** A change whose plan is just its checked input. */
const planned = (plan: Record<string, unknown>, run: () => Promise<unknown>): Prepared => ({ plan: async () => plan, run });

export const OPERATIONS = {
  server: read(async (backend) => (await backend.server()).status),
  config: read(async (backend) => (await backend.server()).config),
  control: change((backend, input) => {
    const action = matching(input, "action", /^(start|stop|restart)$/) as ServiceAction;
    return planned({ action }, () => backend.control(action));
  }),
  dashboard: read((backend) => backend.dashboard()),
  logs: read(async (backend, input) => ({ lines: await backend.logs(lines(input)) })),

  teams: read(async (backend) => ({ teams: await backend.teams() })),
  teamCreate: change((backend, input) => {
    const project = matching(input, "project", PROJECT);
    const password = typeof input.writerPassword === "string" ? input.writerPassword : "";
    return planned({ project }, () => backend.createTeam(project, password));
  }),
  teamRestart: change((backend, input) => {
    const project = matching(input, "project", PROJECT);
    return planned({ project }, () => backend.restartTeam(project));
  }),
  teamLogs: read(async (backend, input) => ({ lines: await backend.teamLogs(matching(input, "project", PROJECT), lines(input)) })),

  tokens: read((backend, input) => backend.tokens(store(input))),
  tokenCreate: change((backend, input) => {
    const target = store(input);
    const name = matching(input, "name", KEY_NAME);
    // As on the server's own page: a device of the owner may write, a teammate of a team store may only read.
    const granted = scope(input, target === PERSONAL_STORE ? "read_write" : "read");
    return planned({ store: target, name, scope: granted }, () => backend.createToken(target, name, granted));
  }),
  tokenRevoke: change((backend, input) => {
    const target = store(input);
    const id = matching(input, "id", ID);
    return {
      plan: async () => ({ store: target, token: (await backend.tokens(target)).tokens.find((token) => token.id === id) ?? { id } }),
      run: async () => {
        await backend.revokeToken(target, id);
        return { revoked: id };
      },
    };
  }),

  members: read((backend) => backend.members()),
  memberAdd: change((backend, input) => {
    const handle = matching(input, "handle", HANDLE);
    const fields = memberFields(input);
    return planned({ handle, ...fields }, () => backend.addMember(handle, fields));
  }),
  memberEdit: change((backend, input) => {
    const id = matching(input, "memberId", ID);
    // The server replaces all three fields, so the ones not given keep their current value.
    const merged = async () => memberFields(input, await findMember(backend, id));
    return { plan: async () => ({ memberId: id, ...(await merged()) }), run: async () => backend.editMember(id, await merged()) };
  }),
  memberEnd: change((backend, input) => {
    const id = matching(input, "memberId", ID);
    const ending = async () => {
      const member = await findMember(backend, id);
      if (member.owner) throw new DockError("admin_refused", m("admin.ownerCannotEnd"));
      return member;
    };
    return {
      plan: async () => {
        const member = await ending();
        return { memberId: id, handle: member.handle, keysToRevoke: member.activeKeyCount };
      },
      run: async () => {
        await ending();
        return backend.endMember(id);
      },
    };
  }),

  keys: read(async (backend, input) => ({ keys: await backend.memberKeys(matching(input, "memberId", ID)) })),
  unrecordedTokens: read(async (backend, input) => ({ tokens: await backend.unrecordedTokens(store(input)) })),
  keyIssue: change((backend, input) => {
    const memberId = matching(input, "memberId", ID);
    const target = store(input);
    const name = matching(input, "name", KEY_NAME);
    const granted = scope(input, "read");
    return planned({ memberId, store: target, name, scope: granted }, () => backend.issueMemberKey(memberId, target, name, granted));
  }),
  keyLink: change((backend, input) => {
    const memberId = matching(input, "memberId", ID);
    const target = store(input);
    const tokenId = matching(input, "tokenId", ID);
    return planned({ memberId, store: target, tokenId }, async () => {
      await backend.linkToken(memberId, target, tokenId);
      return { linked: tokenId };
    });
  }),
  keyReveal: read((backend, input) => {
    const keyId = matching(input, "keyId", ID);
    const adminKey = text(input, "adminKey");
    if (!adminKey) throw new DockError("bad_request", m("admin.needKeyAgain"));
    return backend.revealKey(keyId, adminKey);
  }),
  keyRevoke: change((backend, input) => {
    const keyId = matching(input, "keyId", ID);
    return planned({ keyId }, async () => {
      await backend.revokeMemberKey(keyId);
      return { revoked: keyId };
    });
  }),
} satisfies Record<string, Operation>;

export type OperationName = keyof typeof OPERATIONS;
