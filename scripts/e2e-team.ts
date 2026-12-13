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
  return async (method: string, path: string, body?: unknown, prefix = "/api/v1"): Promise<any> => {
    const runDir = join(stateDir(box), "run");
    const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${uiPort}${prefix}${path}`, {
      method,
      headers: { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim(), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.json();
  };
}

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
    // The screens go through the UI server's own routes, so the owner is checked there.
    const admin = await owner("POST", "/brains", { name: "Team", url, adminKey: adminToken }, "/api");
    check(admin.ok, `the owner connects with only the admin token and gets a key (${admin.error ?? "ok"})`);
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

    const changed = await owner("POST", "/brains/keys", { id: admin.data.id, replace: issued.data.id, name: "e2e member", read: ["common"], write: "common" });
    check(changed.ok && changed.data.key !== issued.data.key, `new permissions issue a new key (${changed.error?.message ?? "ok"})`);
    check((await api("GET", "/brains/search?q=" + encodeURIComponent("배포"))).data.failed.length === 1, "the replaced key stops working");
    await owner("POST", "/brains/keys/revoke", { id: admin.data.id, keyId: changed.data.id });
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
