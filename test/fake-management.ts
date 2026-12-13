// A management server in memory, shaped like the routes admin mode calls. All names and addresses are made up.

export const FAKE_KEY = "fake-admin-key";
export const FAKE_URL = "http://manage.test";
export const LOGIN_PATH = `/admin/auth/${"ab".repeat(32)}`;

interface Token {
  id: string;
  name: string;
  brain: string;
  scopes: string[];
  is_active: boolean;
  created_at: string;
  last_used_at: string | null;
}

interface Member {
  id: number;
  handle: string;
  display_name: string;
  contact: string;
  memo: string;
  is_active: boolean;
  is_owner: boolean;
}

interface Key {
  id: number;
  member: number;
  token: string;
  secret: string | null;
}

const json = (value: unknown, status = 200) => Response.json(value, { status });
const refuse = (error: string, code: string, status = 409, extra: Record<string, unknown> = {}) => json({ error, code, ...extra }, status);

export function fakeManagement() {
  const state = {
    running: true,
    /** Every request as "METHOD /path". */
    calls: [] as string[],
    /** A route ("METHOD /path") that answers with a refusal. */
    refused: "",
    /** true: creating a team store stops after the write account exists. */
    halfTeam: false,
    tokens: [] as Token[],
    members: [{ id: 1, handle: "owner", display_name: "Owner", contact: "", memo: "", is_active: true, is_owner: true }] as Member[],
    keys: [] as Key[],
    teams: [] as string[],
  };
  let serial = 0;

  const mint = (brain: string, name: string, preset: string) => {
    const token: Token = { id: `t${++serial}`, name, brain, scopes: preset === "read_write" ? ["read", "write"] : ["read"], is_active: true, created_at: "2026-01-01T00:00:00Z", last_used_at: null };
    state.tokens.push(token);
    return { token, secret: `secret-of-${token.id}` };
  };
  const connection = (brain: string) => ({
    mcp_url: `${FAKE_URL}/${brain === "personal" ? "mcp" : `team/${brain}/mcp`}`,
    mcp_server_name: brain === "personal" ? "gbrain" : `gbrain-${brain}`,
    is_team: brain !== "personal",
    brain,
  });
  const revoke = (id: string) => {
    const token = state.tokens.find((entry) => entry.id === id);
    if (token) token.is_active = false;
    return !!token;
  };
  const keysOf = (member: number) => state.keys.filter((key) => key.member === member);
  const tokenOf = (key: Key) => state.tokens.find((token) => token.id === key.token)!;
  const memberView = (member: Member) => {
    const live = keysOf(member.id).filter((key) => tokenOf(key).is_active);
    return { ...member, active_key_count: live.length, brains: [...new Set(live.map((key) => tokenOf(key).brain))] };
  };
  const team = (project: string) => ({
    project,
    service_name: `gbrain-${project}`,
    service_state: "running",
    service_running: true,
    is_healthy: true,
    ...connection(project),
    port: 4000,
    database_name: `gbrain_${project}`,
    writer_role: `${project}_writer`,
  });

  async function fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/gbrain/, "");
    state.calls.push(`${method} ${path}`);
    if ((init?.headers as Record<string, string>)["X-API-Key"] !== FAKE_KEY) return new Response("<html>401</html>", { status: 401 });
    if (state.refused === `${method} ${path}`) return refuse("not now", "busy", 409, { next_step: "try later" });
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    const brain = url.searchParams.get("brain") ?? body.brain ?? "personal";
    let match: RegExpExecArray | null;
    const is = (verb: string, pattern: RegExp) => method === verb && !!(match = pattern.exec(path));

    if (is("GET", /^\/status$/)) {
      return json({
        service_state: state.running ? "running" : "stopped",
        service_running: state.running,
        is_healthy: state.running,
        version: "1.0.0",
        installed_version: "1.1.0",
        is_restart_pending: true,
        service_name: "gbrain",
        has_admin_token: true,
        engine: "postgres",
        database: { host: "db.test", port: 5432, name: "brain", user: "reader", password: "never-shown" },
        embedding_model: "test-embed",
        embedding_dimensions: 768,
        server_url: "http://reader:never-shown@internal.test:3131",
        database_url: "postgres://reader:never-shown@db.test/brain",
      });
    }
    if (is("POST", /^\/control\/(start|stop|restart)$/)) {
      state.running = match![1] !== "stop";
      return json({ summary: `${match![1]} done` });
    }
    if (is("POST", /^\/admin-login$/)) return json({ login_path: LOGIN_PATH });
    if (is("GET", /^\/logs$/)) return json({ logs: ["started", `request with ${FAKE_KEY}`] });

    if (is("GET", /^\/teams$/)) return json({ brains: state.teams.map(team) });
    if (is("POST", /^\/teams$/)) {
      const writer_secret = { sync_connection_url: `postgres://${body.project}_writer:once@db.test/gbrain_${body.project}` };
      if (state.halfTeam) return refuse("service did not start", "service_failed", 500, { writer_secret, steps: { database: "created" } });
      state.teams.push(body.project!);
      return json({ brain: team(body.project!), steps: { database: "created", service: "installed" }, writer_secret });
    }
    if (is("POST", /^\/teams\/([^/]+)\/control\/restart$/)) return json({ summary: `${match![1]} restarted` });
    if (is("GET", /^\/teams\/([^/]+)\/logs$/)) return json({ logs: [`${match![1]} up`] });

    if (is("GET", /^\/tokens$/)) {
      return json({ ...connection(brain), default_scope_preset: brain === "personal" ? "read_write" : "read_only", tokens: state.tokens.filter((token) => token.brain === brain) });
    }
    if (is("POST", /^\/tokens$/)) return json({ ...mint(brain, body.name!, body.scope_preset!), ...connection(brain) });
    if (is("POST", /^\/tokens\/([^/]+)\/revoke$/)) return revoke(match![1]!) ? json({}) : refuse("no such token", "token_not_found", 404);

    if (is("GET", /^\/members$/)) return json({ is_key_secret_configured: true, key_secret_env_name: "KEY_SECRET", members: state.members.map(memberView) });
    if (is("POST", /^\/members$/)) {
      const member = { id: state.members.length + 1, contact: "", memo: "", ...body, is_active: true, is_owner: false } as unknown as Member;
      state.members.push(member);
      return json({ member: memberView(member) });
    }
    if (is("GET", /^\/members\/unrecorded-tokens$/)) {
      return json({ tokens: state.tokens.filter((token) => token.brain === brain && token.is_active && !state.keys.some((key) => key.token === token.id)) });
    }
    if (is("PUT", /^\/members\/(\d+)$/)) {
      const member = state.members.find((entry) => entry.id === Number(match![1]))!;
      Object.assign(member, body);
      return json({ member: memberView(member) });
    }
    if (is("POST", /^\/members\/(\d+)\/end$/)) {
      const id = Number(match![1]);
      state.members.find((entry) => entry.id === id)!.is_active = false;
      const live = keysOf(id).filter((key) => tokenOf(key).is_active);
      for (const key of live) revoke(key.token);
      return json({ revoked_key_ids: live.map((key) => key.id) });
    }
    if (is("GET", /^\/members\/(\d+)\/keys$/)) {
      return json({
        keys: keysOf(Number(match![1])).map((key) => {
          const token = tokenOf(key);
          return { id: key.id, token_name: token.name, brain: token.brain, scopes: token.scopes, issued_at: token.created_at, last_used_at: null, is_revoked: !token.is_active, live_status: "active", has_stored_secret: key.secret !== null };
        }),
      });
    }
    if (is("POST", /^\/members\/(\d+)\/keys$/)) {
      const minted = mint(brain, body.name!, body.scope_preset!);
      state.keys.push({ id: ++serial, member: Number(match![1]), token: minted.token.id, secret: minted.secret });
      return json({ ...minted, ...connection(brain) });
    }
    if (is("POST", /^\/members\/(\d+)\/keys\/link$/)) {
      state.keys.push({ id: ++serial, member: Number(match![1]), token: body.token_id!, secret: null });
      return json({});
    }
    if (is("POST", /^\/member-keys\/(\d+)\/reveal$/)) {
      if (body.admin_key !== FAKE_KEY) return refuse(`admin key ${body.admin_key} does not match`, "admin_key_mismatch", 400);
      const key = state.keys.find((entry) => entry.id === Number(match![1]))!;
      return json({ token: tokenOf(key), secret: key.secret, auto_hide_seconds: 60, ...connection(tokenOf(key).brain) });
    }
    if (is("POST", /^\/member-keys\/(\d+)\/revoke$/)) {
      const key = state.keys.find((entry) => entry.id === Number(match![1]));
      return key && revoke(key.token) ? json({}) : refuse("no such key", "key_not_found", 404);
    }
    return new Response("<html>not found</html>", { status: 404 });
  }

  return { state, fetch };
}
