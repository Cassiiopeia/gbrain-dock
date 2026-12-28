// The ai-programs case of e2e.ts: the real omp and pi, with the extension connected, while a maintenance job has the gbrain server stopped.
// Both have to show the server's own sentence, and what is said after the job has to reach the brain. Needs `omp` and `pi` on the PATH.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { getSecret } from "../src/core/secrets.ts";
import type { Helpers } from "./e2e-network-folder.ts";
import { model } from "./e2e-model.ts";

const SENTENCE = "the brain is busy with maintenance; try again in a few minutes";

/** The stand-in model for both sides: gbrain's embeddings wait while `isHeld`, so the job lasts as long as the check needs it. */
export function serveModel() {
  const state = { isHeld: false };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 255,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const body = await request.text();
      if (path.includes("embed")) while (state.isHeld) await Bun.sleep(200);
      if (!path.includes("chat") || !body.includes('"stream":true')) return fetch(`http://127.0.0.1:${model.port}${path}`, { method: request.method, headers: { "content-type": "application/json" }, body: body || undefined });
      const part = (choices: object[]) => `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fake-llm", choices, usage: choices.length ? undefined : { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } })}\n\n`;
      return new Response(`${part([{ index: 0, delta: { role: "assistant", content: "a made-up answer" }, finish_reason: null }])}${part([{ index: 0, delta: {}, finish_reason: "stop" }])}${part([])}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { state, server };
}

/** One of the programs with its window left out: it reads requests and says what it shows, a line each. */
export function open(name: string, home: string, folder = "project") {
  const shown: string[] = [];
  const program = spawn(name, ["--mode", "rpc", "--model", "standin/fake-llm"], { cwd: join(home, folder), env: { ...process.env, HOME: home, USERPROFILE: home }, stdio: ["pipe", "pipe", "inherit"] });
  let rest = "";
  program.stdout!.on("data", (data) => {
    const lines = (rest + String(data)).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line.includes('"method":"notify"')) shown.push(JSON.parse(line).message);
  });
  return {
    name,
    shown,
    say: (message: string) => void program.stdin!.write(`${JSON.stringify({ id: message, type: "prompt", message })}\n`),
    close: () => void program.kill(),
  };
}

/** The stand-in model in the settings of pi and omp. */
export function addModel(home: string, port: number): void {
  const models = JSON.stringify({ providers: { standin: { baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions", apiKey: "none", models: [{ id: "fake-llm", name: "fake-llm", contextWindow: 128000, maxTokens: 4000 }] } } });
  for (const [folder, file] of [[".pi", "models.json"], [".omp", "models.yml"]]) {
    mkdirSync(join(home, folder!, "agent"), { recursive: true });
    writeFileSync(join(home, folder!, "agent", file!), models);
  }
}

export async function aiPrograms({ sandbox, removeSandbox, configure, install, run, healthy, maintain, check, stateDir, docsDir }: Helpers): Promise<void> {
  const box = sandbox("ai");
  const { state, server } = serveModel();
  const settings = () => JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8"));
  const page = (name: string) => writeFileSync(join(docsDir(box), `${name}.md`), `# ${name}\n\nmade-up text of ${name}\n`);
  const programs: ReturnType<typeof open>[] = [];
  const until = async (seconds: number, isDone: () => boolean | Promise<boolean>): Promise<boolean> => {
    for (let i = 0; i < seconds; i++) {
      if (await isDone()) return true;
      await Bun.sleep(1000);
    }
    return false;
  };
  const answer = () => fetch(`http://127.0.0.1:${settings().port}/mcp`).then(async (response) => ({ status: response.status, text: await response.text() }), () => ({ status: 0, text: "" }));
  const search = async (text: string): Promise<string> => {
    const response = await fetch(`http://127.0.0.1:${settings().port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${await getSecret(makeCtx({ home: box.home }), "mcp-token")}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search", arguments: { query: text } } }),
    });
    return response.text();
  };

  try {
    await configure(box);
    await run(box, ["config", "--set", `ollama.url=http://127.0.0.1:${server.port}`, "--apply"]);
    page("one");
    await install(box);
    await run(box, []);
    await healthy(box);
    await maintain(box);

    mkdirSync(join(box.home, "project"));
    addModel(box.home, server.port!);
    await run(box, ["harness", "apply", "--apply"]);
    programs.push(open("pi", box.home), open("omp", box.home));

    page("two");
    state.isHeld = true;
    const job = maintain(box);
    check(await until(120, async () => (await answer()).status === 503), "a maintenance job has the server stopped, and its port answers 503");
    console.log(`    the port: ${(await answer()).text}`);
    for (const program of programs) {
      program.say(`what is the made-up word of ${program.name}`);
      await until(60, () => program.shown.length > 1);
      for (const line of program.shown) console.log(`    ${program.name} shows: ${line}`);
      check(program.shown.some((line) => line.includes(`HTTP 503: ${SENTENCE}`)), `${program.name} shows the server's sentence`);
    }

    state.isHeld = false;
    const last = await job;
    check(!last.issues.length, `the job ends without problems (${last.issues.join("; ")})`);
    await healthy(box);
    for (const program of programs) {
      const before = program.shown.length;
      const first = `what is the made-up word of ${program.name}`;
      program.say(`and the second made-up word of ${program.name}`);
      const isSaved = await until(60, async () => (await search(first)).includes(first));
      for (const line of program.shown.slice(before)) console.log(`    ${program.name} shows after the job: ${line}`);
      check(isSaved, `what was said to ${program.name} during the job is in the brain after the next save`);
    }
  } finally {
    state.isHeld = false;
    for (const program of programs) program.close();
    server.stop(true);
    await removeSandbox(box);
  }
}
