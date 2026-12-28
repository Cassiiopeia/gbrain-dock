// The waiting-saves case of e2e.ts: a save the gbrain server took and cannot write yet is said on the dashboard, and goes away by itself.

import { readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { getSecret } from "../src/core/secrets.ts";
import type { Box, run as runProgram } from "./e2e.ts";

interface Helpers {
  sandbox(name: string): Box;
  removeSandbox(box: Box): Promise<void>;
  configure(box: Box): Promise<void>;
  install(box: Box): Promise<void>;
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
}

const LOOK_EVERY_MS = 5_000;

export async function waitingSaves({ sandbox, removeSandbox, configure, install, run, healthy, check, stateDir }: Helpers): Promise<void> {
  const box = sandbox("waiting");
  const runDir = join(stateDir(box), "run");
  // The route the dashboard asks
  const waiting = async (): Promise<{ count: number; since: string | null; lockFolder: string | null; shownAfterSeconds: number }> => {
    const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${uiPort}/api/v1/database/waiting-saves`, { headers: { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim() } });
    const answer = await response.json();
    if (!answer.ok) throw new Error(`waiting-saves: ${JSON.stringify(answer)}`);
    return answer.data;
  };
  const tool = async (name: string, args: object): Promise<string> => {
    const { port } = JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${await getSecret(makeCtx({ home: box.home }), "mcp-token")}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return response.text();
  };
  const save = (name: string) => tool("put_page", { slug: `notes/${name}`, content: `---\ntitle: ${name}\ntype: note\n---\nmade-up text of ${name}` });
  /** Looks until `isEnough`, and says each change. */
  const watch = async (seconds: number, isEnough: (seen: Awaited<ReturnType<typeof waiting>>) => boolean) => {
    const started = Date.now();
    for (let last = ""; ; await Bun.sleep(LOOK_EVERY_MS)) {
      const seen = await waiting();
      const after = Math.round((Date.now() - started) / 1000);
      const words = JSON.stringify({ count: seen.count, lockFolder: seen.lockFolder });
      if (words !== last) console.log(`    after ${after} s: ${words}`);
      last = words;
      if (isEnough(seen) || after >= seconds) return { seen, after };
    }
  };

  try {
    await configure(box);
    await install(box);
    await run(box, []);
    await healthy(box);

    await save("made-up-quick-page");
    const quick = await watch(20, (seen) => seen.count > 0);
    check(quick.seen.count === 0, "a save that is written at once is never said");

    // A file in place of the lock folder: gbrain takes the save and cannot write it
    const records = join(box.home, ".gbrain", "persistence", "managed-roots");
    const [root] = readdirSync(records).map((name) => ({ ...JSON.parse(readFileSync(join(records, name), "utf8")), owner: name.split(".")[1] })).filter((record) => record.source_id);
    const locks = dirname(JSON.parse(readFileSync(join(dirname(root.root), `.gbrain-owner-${root.owner}.json`), "utf8")).coordinationPath);
    renameSync(locks, `${locks}-away`);
    writeFileSync(locks, "");
    const answer = await save("made-up-held-page");
    check(answer.includes("write_pending"), "gbrain takes the save and does not write it (write_pending)");
    const held = await watch(120, (seen) => seen.count > 0);
    check(held.seen.count === 1 && held.seen.since, `the waiting save is said, with since when (${held.seen.since})`);
    check((Date.now() - Date.parse(held.seen.since!)) / 1000 >= held.seen.shownAfterSeconds, `not before it waited ${held.seen.shownAfterSeconds} s`);
    check(held.seen.lockFolder === locks, `the folder that cannot be used is named (${held.seen.lockFolder})`);

    unlinkSync(locks);
    renameSync(`${locks}-away`, locks);
    const freed = await watch(120, (seen) => seen.count === 0);
    check(freed.seen.count === 0, `it goes away by itself (${freed.after} s after the folder is back)`);
    check((await tool("get_page", { slug: "notes/made-up-held-page" })).includes("made-up text of"), "the page that waited can be read");

    const logs = join(stateDir(box), "logs");
    const written = readdirSync(logs).filter((name) => name.endsWith(".log")).map((name) => readFileSync(join(logs, name), "utf8")).join("\n");
    check(written.includes("reason=writer_lock_unavailable"), "gbrain's reason is in the log");
    check(!written.includes("made-up-held-page") && !written.includes("made-up text of"), "no page name and no page text is in the log");
  } finally {
    await removeSandbox(box);
  }
}
