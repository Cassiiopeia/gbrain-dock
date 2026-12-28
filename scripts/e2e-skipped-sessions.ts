// The skipped-sessions case of e2e.ts (Windows): the real omp and pi in a folder a tool makes for its own run
// (...\gbrain-claude-cli-cwd-1234), and with nothing but a greeting, leave nothing in the brain; a conversation beside them does.
// Sessions of both kinds that are stored already are listed, removed and put back by the cleanup.

import { mkdirSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { getSecret } from "../src/core/secrets.ts";
import { addModel, open, serveModel } from "./e2e-ai-programs.ts";
import type { Helpers } from "./e2e-network-folder.ts";

const TOOL_FOLDER = "gbrain-claude-cli-cwd-1234";

export async function skippedSessions({ sandbox, removeSandbox, configure, install, run, healthy, check, stateDir }: Helpers): Promise<void> {
  const box = sandbox("sessions");
  const { server } = serveModel();
  const programs: ReturnType<typeof open>[] = [];
  const call = async (name: string, args: object): Promise<string> => {
    const { port } = JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${await getSecret(makeCtx({ home: box.home }), "mcp-token")}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return response.text();
  };
  /** The session pages gbrain wrote out as files, by path. */
  const stored = (): string[] => {
    const root = join(box.home, ".gbrain");
    return existsSync(root) ? readdirSync(root, { recursive: true }).map(String).filter((path) => /[\\/]sessions[\\/].*\.md$/.test(path)).sort() : [];
  };
  const waitStored = async (count: number) => {
    for (let i = 0; i < 90 && stored().length < count; i++) await Bun.sleep(1000);
    return stored();
  };

  try {
    await configure(box);
    await run(box, ["config", "--set", `ollama.url=http://127.0.0.1:${server.port}`, "--apply"]);
    await install(box);
    await run(box, []);
    await healthy(box);
    for (const folder of ["project", TOOL_FOLDER]) mkdirSync(join(box.home, folder));
    addModel(box.home, server.port!);
    await run(box, ["harness", "apply", "--apply"]);

    for (const name of ["pi", "omp"]) {
      const inToolFolder = open(name, box.home, TOOL_FOLDER);
      const greeting = open(name, box.home);
      programs.push(inToolFolder, greeting);
      inToolFolder.say(`please sort the made-up list of ${name}`);
      greeting.say("hello");
    }
    // As long as an ordinary one needs below, and more
    await Bun.sleep(45_000);
    check(!stored().length, `nothing is stored of the four sessions (${stored().length})`);

    for (const name of ["pi", "omp"]) {
      const ordinary = open(name, box.home);
      programs.push(ordinary);
      ordinary.say(`what is the made-up word of ${name}`);
    }
    const conversations = await waitStored(2);
    for (const path of conversations) console.log(`    stored: ${path}`);
    check(conversations.length === 2, `an ordinary conversation of each program is stored (${conversations.length})`);

    // Sessions an earlier version stored: the same pages, with the folder or the words of the other two kinds
    const kinds = { "tool-folder": (text: string) => text.replaceAll(join(box.home, "project"), join(box.home, TOOL_FOLDER)), "greeting-only": (text: string) => text.replace(/what is the made-up word of \w+/g, "hello") };
    let number = 0;
    for (const [kind, change] of Object.entries(kinds)) {
      const path = conversations[number]!;
      const text = readFileSync(join(box.home, ".gbrain", path), "utf8");
      const slug = path.replaceAll("\\", "/").replace(/^.*?(?=sessions\/)/, "").replace(/\.md$/, "");
      const id = `00000000-0000-4000-8000-00000000000${++number}`;
      const old = /[0-9a-f]{8}-[0-9a-f-]{27}/.exec(text)?.[0] ?? slug.split("/").at(-1)!;
      const reply = await call("put_page", { slug: slug.replace(old, id).replace(/[^/]*$/, (last) => (slug.includes(old) ? last : id)), content: change(text).replaceAll(old, id) });
      console.log(`    stored as before, ${kind}: ${reply.replace(/\s+/g, " ").slice(0, 200)}`);
    }
    await waitStored(4);
    const listed = await run(box, ["sessions", "cleanup"]);
    console.log(`    the cleanup lists: ${JSON.stringify(listed.data?.byReason)}, ${listed.data?.candidates?.length} sessions`);
    check(listed.data?.byReason?.["tool-folder"] === 1 && listed.data?.byReason?.["greeting-only"] === 1 && listed.data.candidates.length === 2, "the cleanup lists those two and no conversation");
    const removed = await run(box, ["sessions", "cleanup", "--apply"]);
    console.log(`    removed: ${JSON.stringify(removed.data).slice(0, 300)}`);
    const after = await run(box, ["sessions", "cleanup"]);
    check(!after.data?.candidates?.length, "none is left after it");
    for (const name of ["pi", "omp"]) check((await call("search", { query: `made-up word of ${name}` })).includes(`made-up word of ${name}`), `the conversation with ${name} is still there`);
    const back = await run(box, ["sessions", "restore", "--apply"]);
    console.log(`    put back: ${JSON.stringify(back.data).slice(0, 300)}`);
    check((await run(box, ["sessions", "cleanup"])).data?.candidates?.length === 2, "they can be put back");
  } finally {
    for (const program of programs) program.close();
    server.stop(true);
    await removeSandbox(box);
  }
}
