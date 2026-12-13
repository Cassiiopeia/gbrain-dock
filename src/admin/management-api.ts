// AdminBackend over a server's management API: routes under <address>/gbrain, signed with the X-API-Key header.
// Answers are copied field by field, so nothing the server adds (a password, say) travels further.

import type { IssuedKey, KeyScope, Member, TeamCreation } from "../core/contract-admin.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import { redactText } from "../core/redact.ts";
import type { FetchLike } from "../serve/probes.ts";
import type { AdminBackend, MemberFields } from "./backend.ts";

const READ_TIMEOUT_MS = 20_000;
const CONTROL_TIMEOUT_MS = 2 * 60_000;
/** Creating a team store installs a database and a service on the server. */
const CREATE_TIMEOUT_MS = 10 * 60_000;

type Row = Record<string, unknown>;

const row = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : []);
const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value) : "");
const optional = (value: unknown): string | null => text(value) || null;
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const words = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const preset = (scope: KeyScope) => (scope === "read_write" ? "read_write" : "read_only");
const segment = encodeURIComponent;

/** A URL from the server without any user name or password in it. */
const bareUrl = (value: unknown): string => text(value).replace(/\/\/[^/@\s]*@/, "//");

interface Answer {
  ok: boolean;
  status: number;
  body: Row;
}

interface Options {
  body?: unknown;
  timeout?: number;
  /** Values of this request that must not come back in an error text. */
  secrets?: string[];
}

export function makeManagementApi(baseUrl: string, apiKey: string, fetchFn: FetchLike = fetch): AdminBackend {
  const clean = (message: string, secrets: string[] = []) => redactText(message, [apiKey, ...secrets]);

  /** Sends one request. A wrong key and an address that is no management server throw; a refusal is returned. */
  async function send(method: string, path: string, options: Options = {}): Promise<Answer> {
    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}/gbrain${path}`, {
        method,
        headers: { "X-API-Key": apiKey, "content-type": "application/json" },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        // The key must not follow a redirect to another address.
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeout ?? READ_TIMEOUT_MS),
      });
    } catch (error) {
      throw new DockError("admin_unreachable", m("admin.unreachable", { error: clean(errorMessage(error), options.secrets) }));
    }
    const parsed: unknown = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) throw new DockError("admin_key_rejected", m("admin.keyRejected"));
    const isObject = !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
    if ((response.ok && !isObject) || (response.status >= 300 && response.status < 400)) throw new DockError("admin_unreachable", m("admin.notManagement", { status: response.status }));
    return { ok: response.ok, status: response.status, body: row(parsed) };
  }

  function refusal(answer: Answer, secrets: string[] = []): DockError {
    const { error, message, code, next_step } = answer.body;
    const reason = text(error) || text(message) || `HTTP ${answer.status}`;
    const detail = text(code) ? `${reason} [${text(code)}]` : reason;
    return new DockError("admin_refused", m("admin.refused", { error: clean(detail, secrets) }), text(next_step) ? clean(text(next_step), secrets) : undefined);
  }

  async function call(method: string, path: string, options: Options = {}): Promise<Row> {
    const answer = await send(method, path, options);
    if (!answer.ok) throw refusal(answer, options.secrets);
    return answer.body;
  }

  const logLines = async (path: string) => words((await call("GET", path)).logs).map((line) => clean(line));
  const summary = async (path: string) => ({ summary: clean(text((await call("POST", path, { body: {}, timeout: CONTROL_TIMEOUT_MS })).summary)) });

  function issued(body: Row): IssuedKey {
    const token = row(body.token);
    if (!text(body.secret)) throw new DockError("admin_refused", m("admin.refused", { error: "no key in the answer" }));
    return {
      name: text(token.name),
      scopes: words(token.scopes),
      secret: text(body.secret),
      mcpUrl: bareUrl(body.mcp_url),
      mcpServerName: text(body.mcp_server_name),
      isTeam: body.is_team === true,
      hideAfterSeconds: count(body.auto_hide_seconds),
    };
  }

  const member = (value: Row): Member => ({
    id: text(value.id),
    handle: text(value.handle),
    displayName: text(value.display_name),
    contact: text(value.contact),
    memo: text(value.memo),
    active: value.is_active === true,
    owner: value.is_owner === true,
    activeKeyCount: count(value.active_key_count) ?? 0,
    stores: words(value.brains),
  });
  const fieldsBody = (fields: MemberFields) => ({ display_name: fields.displayName, contact: fields.contact, memo: fields.memo });

  return {
    async server() {
      const body = await call("GET", "/status");
      if (typeof body.service_running !== "boolean" && !text(body.service_state)) throw new DockError("admin_unreachable", m("admin.notManagement", { status: 200 }));
      const unreadable = !!body.config_error;
      const settings = unreadable ? {} : body;
      const database = row(settings.database);
      return {
        status: {
          state: text(body.service_state) || "unknown",
          running: body.service_running === true,
          healthy: body.is_healthy === true,
          version: optional(body.version),
          installedVersion: optional(body.installed_version),
          restartPending: body.is_restart_pending === true,
          serviceName: optional(body.service_name),
        },
        config: {
          unreadable,
          engine: optional(settings.engine),
          database: text(database.host) ? { host: text(database.host), port: count(database.port), name: text(database.name), user: text(database.user) } : null,
          embeddingModel: optional(settings.embedding_model),
          embeddingDimensions: count(settings.embedding_dimensions),
          internalUrl: bareUrl(settings.server_url) || null,
          adminTokenReady: body.has_admin_token === true,
        },
      };
    },
    control: (action) => summary(`/control/${segment(action)}`),
    async dashboard() {
      const path = text((await call("POST", "/admin-login", { body: {} })).login_path);
      // Only the documented one-time path: the server must not be able to send the browser elsewhere.
      if (!/^\/admin\/auth\/[0-9a-f]{64}$/i.test(path)) throw new DockError("admin_refused", m("admin.refused", { error: "unexpected sign-in address" }));
      return { url: `${new URL(baseUrl).origin}${path}` };
    },
    logs: (lines) => logLines(`/logs?lines=${lines}`),

    async teams() {
      return rows((await call("GET", "/teams")).brains).map((team) => ({
        project: text(team.project),
        serviceName: text(team.service_name),
        state: text(team.service_state) || "unknown",
        running: team.service_running === true,
        healthy: team.is_healthy === true,
        mcpUrl: bareUrl(team.mcp_url),
        mcpServerName: text(team.mcp_server_name),
        port: count(team.port),
        databaseName: text(team.database_name),
        writerRole: text(team.writer_role),
      }));
    },
    async createTeam(project, writerPassword): Promise<TeamCreation> {
      const secrets = [writerPassword];
      const answer = await send("POST", "/teams", { body: { project, writer_password: writerPassword }, timeout: CREATE_TIMEOUT_MS, secrets });
      const writer = text(row(answer.body.writer_secret).sync_connection_url) || null;
      // A half-way failure still carries the new account's password, which cannot be asked for again.
      if (!answer.ok && !writer) throw refusal(answer, secrets);
      return {
        created: answer.ok,
        project,
        steps: Object.fromEntries(Object.entries(row(answer.body.steps)).map(([step, result]) => [step, text(result)])),
        writerConnectionUrl: writer,
        error: answer.ok ? null : refusal(answer, secrets).message,
      };
    },
    restartTeam: (project) => summary(`/teams/${segment(project)}/control/restart`),
    teamLogs: (project, lines) => logLines(`/teams/${segment(project)}/logs?lines=${lines}`),

    async tokens(store) {
      const body = await call("GET", `/tokens?brain=${segment(store)}`);
      return {
        store,
        isTeam: body.is_team === true,
        mcpUrl: bareUrl(body.mcp_url),
        mcpServerName: text(body.mcp_server_name),
        defaultScope: body.default_scope_preset === "read_write" ? "read_write" : "read",
        tokens: rows(body.tokens).map((token) => ({
          id: text(token.id),
          name: text(token.name),
          scopes: words(token.scopes),
          active: token.is_active === true,
          createdAt: optional(token.created_at),
          lastUsedAt: optional(token.last_used_at),
        })),
      };
    },
    createToken: async (store, name, scope) => issued(await call("POST", "/tokens", { body: { name, brain: store, scope_preset: preset(scope) } })),
    async revokeToken(store, id) {
      await call("POST", `/tokens/${segment(id)}/revoke`, { body: { brain: store } });
    },

    async members() {
      const body = await call("GET", "/members");
      return { canIssueKeys: body.is_key_secret_configured === true, members: rows(body.members).map(member) };
    },
    addMember: async (handle, fields) => member(row((await call("POST", "/members", { body: { handle, ...fieldsBody(fields) } })).member)),
    editMember: async (id, fields) => member(row((await call("PUT", `/members/${segment(id)}`, { body: fieldsBody(fields) })).member)),
    async endMember(id) {
      return { revokedKeys: words((await call("POST", `/members/${segment(id)}/end`)).revoked_key_ids).length };
    },

    async memberKeys(memberId) {
      return rows((await call("GET", `/members/${segment(memberId)}/keys`)).keys).map((key) => ({
        id: text(key.id),
        name: text(key.token_name),
        store: text(key.brain),
        scopes: words(key.scopes),
        issuedAt: optional(key.issued_at),
        lastUsedAt: optional(key.last_used_at),
        revoked: key.is_revoked === true,
        liveStatus: key.is_revoked === true ? "revoked" : text(key.live_status) || "unknown",
        canReveal: key.is_revoked !== true && key.has_stored_secret === true,
      }));
    },
    async unrecordedTokens(store) {
      const body = await call("GET", `/members/unrecorded-tokens?brain=${segment(store)}`);
      return rows(body.tokens).map((token) => ({ id: text(token.id), name: text(token.name), createdAt: optional(token.created_at) }));
    },
    issueMemberKey: async (memberId, store, name, scope) => issued(await call("POST", `/members/${segment(memberId)}/keys`, { body: { brain: store, name, scope_preset: preset(scope) } })),
    async linkToken(memberId, store, tokenId) {
      await call("POST", `/members/${segment(memberId)}/keys/link`, { body: { brain: store, token_id: tokenId } });
    },
    revealKey: async (keyId, adminKey) => issued(await call("POST", `/member-keys/${segment(keyId)}/reveal`, { body: { admin_key: adminKey }, secrets: [adminKey] })),
    async revokeMemberKey(keyId) {
      await call("POST", `/member-keys/${segment(keyId)}/revoke`, { body: {} });
    },
  };
}
