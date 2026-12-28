// A stand-in for the management service of a shared gbrain server: everything the Server screen can do, kept in memory.
// scripts/e2e-admin.py drives the screen against it, so no real server is ever changed. Every request is printed.
//
//   bun scripts/fake-management-server.ts --port 7791 --key <management key>

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => args[args.indexOf(name) + 1 || args.length] ?? fallback;
const PORT = Number(flag("--port", "7791"));
const KEY = flag("--key", "stand-in-key");
/** In every status answer, as a careless server might send it: the app must never show it. */
const DATABASE_PASSWORD = "stand-in-database-password";
/** A new team store with this name stops half way. */
const BROKEN_PROJECT = "halfway";
const BASE = `http://127.0.0.1:${PORT}`;

interface Token { id: string; name: string; brain: string; scopes: string[]; is_active: boolean; created_at: string; last_used_at: string | null }
interface Member { id: string; handle: string; display_name: string; contact: string; memo: string; is_active: boolean; is_owner: boolean }
interface MemberKey { id: string; member: string; token: string; secret: string | null }
interface Team { project: string; service_running: boolean; port: number }

let running = true;
let next = 10;
const log = ["gbrain serve --http listening on 3131", "engine postgres connected", `admin key accepted: ${KEY}`];
const tokens: Token[] = [
  { id: "t-1", name: "office-pc", brain: "personal", scopes: ["read", "write"], is_active: true, created_at: "2026-12-01T01:00:00Z", last_used_at: "2026-12-27T09:30:00Z" },
  { id: "t-2", name: "old-laptop", brain: "personal", scopes: ["read"], is_active: true, created_at: "2026-11-02T01:00:00Z", last_used_at: null },
];
const members: Member[] = [{ id: "m-1", handle: "owner", display_name: "Owner", contact: "", memo: "", is_active: true, is_owner: true }];
const keys: MemberKey[] = [];
const teams: Team[] = [{ project: "website", service_running: true, port: 3141 }];

class Refusal extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const find = <T>(list: T[], test: (entry: T) => boolean, what: string): T => {
  const found = list.find(test);
  if (!found) throw new Refusal(404, `${what} not found`);
  return found;
};
const secretFor = (id: string) => `gbrain_${id}_${"0123456789abcdef".repeat(2)}`;
const store = (brain: string) => (brain === "personal" ? { mcp_url: "http://127.0.0.1:3131/mcp", mcp_server_name: "gbrain", is_team: false } : { mcp_url: `http://127.0.0.1:3141/${brain}/mcp`, mcp_server_name: `gbrain-${brain}`, is_team: true });
const teamView = (team: Team) => ({ ...team, service_name: `gbrain-${team.project}`, service_state: team.service_running ? "running" : "stopped", is_healthy: team.service_running, ...store(team.project), database_name: `gbrain_${team.project}`, writer_role: `${team.project}_writer` });

function makeToken(name: string, brain: string, preset: string): Token {
  if (tokens.some((token) => token.brain === brain && token.name === name && token.is_active)) throw new Refusal(409, `a token named ${name} already exists`, { code: "name_taken" });
  const token: Token = { id: `t-${next++}`, name, brain, scopes: preset === "read_write" ? ["read", "write"] : ["read"], is_active: true, created_at: new Date().toISOString(), last_used_at: null };
  tokens.push(token);
  return token;
}
const liveKeys = (member: Member) => keys.filter((key) => key.member === member.id && find(tokens, (token) => token.id === key.token, "token").is_active);
const memberView = (member: Member) => ({ ...member, active_key_count: liveKeys(member).length, brains: [...new Set(liveKeys(member).map((key) => find(tokens, (token) => token.id === key.token, "token").brain))] });
const keyView = (key: MemberKey) => {
  const token = find(tokens, (entry) => entry.id === key.token, "token");
  return { id: key.id, token_name: token.name, brain: token.brain, scopes: token.scopes, issued_at: token.created_at, last_used_at: token.last_used_at, is_revoked: !token.is_active, live_status: token.is_active ? "active" : "revoked", has_stored_secret: !!key.secret };
};
const newKey = (token: Token) => ({ token, secret: secretFor(token.id), ...store(token.brain) });

type Body = Record<string, string>;
type Handler = (parts: string[], body: Body, query: URLSearchParams) => Record<string, unknown>;

const ROUTES: [string, RegExp, Handler][] = [
  ["GET", /^\/status$/, () => ({
    service_state: running ? "running" : "stopped", service_running: running, is_healthy: running, version: running ? "0.43.7" : null, installed_version: "0.43.8", is_restart_pending: running,
    service_name: "gbrain-server", engine: "postgres", database: { host: "db.example.test", port: 5432, name: "gbrain", user: "gbrain_app", password: DATABASE_PASSWORD },
    embedding_model: "text-embedding-3-small", embedding_dimensions: 1536, server_url: `http://gbrain_app:${DATABASE_PASSWORD}@127.0.0.1:3131`, has_admin_token: true,
  })],
  ["POST", /^\/control\/(start|stop|restart)$/, ([action]) => {
    running = action !== "stop";
    log.push(`service ${action}`);
    return { summary: `service ${action}: done` };
  }],
  ["POST", /^\/admin-login$/, () => ({ login_path: `/admin/auth/${"a1".repeat(32)}` })],
  ["GET", /^\/logs$/, () => ({ logs: log })],
  ["GET", /^\/teams$/, () => ({ brains: teams.map(teamView) })],
  ["POST", /^\/teams$/, (_parts, { project }) => {
    const writer = { writer_secret: { sync_connection_url: `postgres://${project}_writer:made-once@db.example.test/gbrain_${project}` } };
    if (project === BROKEN_PROJECT) throw new Refusal(500, "the service did not start", { code: "service_failed", steps: { database: "created", service: "failed" }, ...writer });
    teams.push({ project: project!, service_running: true, port: 3141 + teams.length });
    return { steps: { database: "created", service: "started" }, ...writer };
  }],
  ["POST", /^\/teams\/([^/]+)\/control\/restart$/, ([project]) => {
    find(teams, (team) => team.project === project, "team store");
    log.push(`team store ${project} restarted`);
    return { summary: "restarted" };
  }],
  ["GET", /^\/teams\/([^/]+)\/logs$/, ([project]) => ({ logs: [`${project}: listening`, ...log.filter((line) => line.includes(` ${project} `))] })],
  ["GET", /^\/tokens$/, (_parts, _body, query) => {
    const brain = query.get("brain") ?? "personal";
    return { ...store(brain), default_scope_preset: brain === "personal" ? "read_write" : "read_only", tokens: tokens.filter((token) => token.brain === brain) };
  }],
  ["POST", /^\/tokens$/, (_parts, body) => newKey(makeToken(body.name!, body.brain!, body.scope_preset!))],
  ["POST", /^\/tokens\/([^/]+)\/revoke$/, ([id]) => {
    find(tokens, (token) => token.id === id, "token").is_active = false;
    return { revoked: id };
  }],
  ["GET", /^\/members$/, () => ({ is_key_secret_configured: true, members: members.map(memberView) })],
  ["POST", /^\/members$/, (_parts, body) => {
    if (members.some((member) => member.handle === body.handle)) throw new Refusal(409, `${body.handle} is already a member`, { code: "handle_taken" });
    const member: Member = { id: `m-${next++}`, handle: body.handle!, display_name: body.display_name!, contact: body.contact!, memo: body.memo!, is_active: true, is_owner: false };
    members.push(member);
    return { member: memberView(member) };
  }],
  ["PUT", /^\/members\/([^/]+)$/, ([id], { display_name, contact, memo }) => {
    const member = Object.assign(find(members, (entry) => entry.id === id, "member"), { display_name, contact, memo });
    return { member: memberView(member) };
  }],
  ["POST", /^\/members\/([^/]+)\/end$/, ([id]) => {
    const member = find(members, (entry) => entry.id === id, "member");
    const ended = liveKeys(member);
    for (const key of ended) find(tokens, (token) => token.id === key.token, "token").is_active = false;
    member.is_active = false;
    return { revoked_key_ids: ended.map((key) => key.id) };
  }],
  ["GET", /^\/members\/unrecorded-tokens$/, (_parts, _body, query) => ({ tokens: tokens.filter((token) => token.is_active && token.brain === query.get("brain") && !keys.some((key) => key.token === token.id)) })],
  ["GET", /^\/members\/([^/]+)\/keys$/, ([id]) => ({ keys: keys.filter((key) => key.member === id).map(keyView) })],
  ["POST", /^\/members\/([^/]+)\/keys$/, ([id], body) => {
    const token = makeToken(body.name!, body.brain!, body.scope_preset!);
    keys.push({ id: `k-${next++}`, member: id!, token: token.id, secret: secretFor(token.id) });
    return newKey(token);
  }],
  ["POST", /^\/members\/([^/]+)\/keys\/link$/, ([id], body) => {
    find(tokens, (token) => token.id === body.token_id, "token");
    keys.push({ id: `k-${next++}`, member: id!, token: body.token_id!, secret: null });
    return { linked: body.token_id };
  }],
  ["POST", /^\/member-keys\/([^/]+)\/reveal$/, ([id], body) => {
    if (body.admin_key !== KEY) throw new Refusal(400, "the management key is wrong", { code: "wrong_key" });
    const key = find(keys, (entry) => entry.id === id, "key");
    return { ...newKey(find(tokens, (token) => token.id === key.token, "token")), auto_hide_seconds: 30 };
  }],
  ["POST", /^\/member-keys\/([^/]+)\/revoke$/, ([id]) => {
    const key = find(keys, (entry) => entry.id === id, "key");
    find(tokens, (token) => token.id === key.token, "token").is_active = false;
    return { revoked: id };
  }],
];

async function answer(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/gbrain/, "");
  if (request.headers.get("x-api-key") !== KEY) return Response.json({ error: "wrong key" }, { status: 401 });
  for (const [method, pattern, handler] of ROUTES) {
    const match = method === request.method ? pattern.exec(path) : null;
    if (!match) continue;
    const body = method === "GET" ? {} : ((await request.json().catch(() => ({}))) as Body);
    try {
      return Response.json(handler(match.slice(1), body, url.searchParams));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return Response.json({ error: error.message, ...error.extra }, { status: error.status });
    }
  }
  return Response.json({ error: "no such route" }, { status: 404 });
}

Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(request) {
    const response = await answer(request);
    console.log(`${request.method} ${new URL(request.url).pathname} ${response.status}`);
    return response;
  },
});
console.log(`stand-in management server on ${BASE}`);
