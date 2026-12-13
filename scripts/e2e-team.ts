// The team brain case of e2e.ts: a second gbrain stands in for the team's server.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Box, run as runProgram } from "./e2e.ts";

interface Helpers {
  sandbox(name: string): Box;
  removeSandbox(box: Box): Promise<void>;
  configure(box: Box): Promise<void>;
  install(box: Box): Promise<void>;
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  maintain(box: Box): Promise<unknown>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
}

// The running program's local API, the one its screens use.
function engine(box: Box, stateDir: Helpers["stateDir"]) {
  return async (method: string, path: string, body?: unknown): Promise<any> => {
    const runDir = join(stateDir(box), "run");
    const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, {
      method,
      headers: { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim(), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.json();
  };
}

/** A first key for the owner, minted with the admin token like the admin dashboard does. */
async function ownerKey(url: string, adminToken: string): Promise<string> {
  const base = url.replace(/\/mcp$/, "");
  const login = await fetch(`${base}/admin/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: adminToken }) });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const minted = await fetch(`${base}/admin/api/api-keys`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "owner", scopes: ["read", "write"] }) });
  return ((await minted.json()) as { token: string }).token;
}

/** A team server (a second gbrain) and a user PC: connect with an issued key, search it, revoke the key, disconnect. */
export async function teamBrain({ sandbox, removeSandbox, configure, install, run, healthy, maintain, check, stateDir }: Helpers): Promise<void> {
  const server = sandbox("teamserver");
  const user = sandbox("teamuser");
  try {
    const adminToken = "e2e-admin-" + "a".repeat(40);
    writeFileSync(join(server.home, "admin-token"), adminToken);
    await configure(server);
    await run(server, ["config", "--set", `gbrain.adminTokenFile=${join(server.home, "admin-token")}`, "--apply"]);
    await install(server);
    await run(server, []);
    await healthy(server);
    await maintain(server);
    const url = `http://127.0.0.1:${JSON.parse(readFileSync(join(stateDir(server), "config.json"), "utf8")).port}/mcp`;

    await configure(user);
    await install(user);
    await run(user, []);
    await healthy(user);
    await maintain(user);
    const api = engine(user, stateDir);
    // The server's own connection stands in for its owner: it holds the admin token and issues keys.
    const owner = engine(server, stateDir);
    const admin = await owner("POST", "/brains", { name: "Team", url, key: await ownerKey(url, adminToken), adminKey: adminToken });
    check(admin.ok, `the owner connects with the admin key (${admin.error?.message ?? admin.code})`);
    const access = await owner("GET", `/brains/access?id=${admin.data.id}`);
    check(access.ok && access.data.projects.some((project: any) => project.id === "common"), "the owner sees the projects");
    const issued = await owner("POST", "/brains/keys", { id: admin.data.id, name: "e2e member", read: ["common"], write: null });
    check(issued.ok && issued.data.key, `a read-only key is issued (${issued.error?.message ?? "ok"})`);

    const joined = await api("POST", "/brains", { name: "Team", url, key: issued.data.key });
    check(joined.ok, `the member connects with that key (${joined.error?.message ?? joined.code})`);
    check(!readFileSync(join(stateDir(user), "config.json"), "utf8").includes(issued.data.key), "the key is not in the settings file");
    const found = await api("GET", "/brains/search?q=" + encodeURIComponent("배포 체크리스트"));
    check(found.data.hits.some((hit: any) => hit.brainId === joined.data.id), `the team brain's page is found (${JSON.stringify(found.data.failed)})`);
    check(found.data.hits.some((hit: any) => hit.brainId === "local"), "the local brain is searched in the same request");
    const refused = await api("GET", `/brains/access?id=${joined.data.id}`);
    check(!refused.ok, "a member without the admin key cannot manage keys");

    await owner("POST", "/brains/keys/revoke", { id: admin.data.id, keyId: issued.data.id });
    const after = await api("GET", "/brains/search?q=" + encodeURIComponent("배포"));
    check(after.data.failed.some((item: any) => item.brainId === joined.data.id), "a revoked key reads nothing");
    await api("POST", "/brains/enabled", { id: joined.data.id, enabled: false });
    const off = await api("GET", "/brains/search?q=" + encodeURIComponent("배포"));
    check(!off.data.failed.length && off.data.hits.every((hit: any) => hit.brainId === "local"), "a brain switched off is not asked");
    await api("POST", "/brains/remove", { id: joined.data.id });
    check(!(await api("GET", "/brains")).data.brains.length, "a removed brain is gone from the list");
  } finally {
    await removeSandbox(user);
    await removeSandbox(server);
  }
}
