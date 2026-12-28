// The update-held case of e2e.ts: gbrain updates on a network that gives nothing. A proxy of this script stands between the
// program and the internet: once it swallows what bun asks for before anything is stopped (the check has five minutes), once it
// turns bun away after the server was stopped for the install.

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import type { Helpers } from "./e2e-network-folder.ts";

type Mode = "open" | "silent" | "refusing";

/** A CONNECT proxy. The addresses GBrain-Dock itself asks for the version stay open: only bun's downloads are held. */
function proxy() {
  const state = { mode: "open" as Mode, held: new Set<string>() };
  const server = createServer((client: Socket) => {
    client.on("error", () => client.destroy());
    client.once("data", (first) => {
      const [, host, port] = /^CONNECT ([^:\s]+):(\d+)/.exec(String(first)) ?? [];
      const isVersionCheck = host === "api.github.com" || host === "raw.githubusercontent.com";
      if (!host || (state.mode === "refusing" && !isVersionCheck)) return void client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      if (state.mode === "silent" && !isVersionCheck) return void state.held.add(host);
      const target = connect(Number(port), host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        client.pipe(target).pipe(client);
      });
      target.on("error", () => client.destroy());
      client.on("close", () => target.destroy());
    });
  });
  return new Promise<{ state: typeof state; port: number; close: () => void }>((done) => server.listen(0, "127.0.0.1", () => done({ state, port: (server.address() as { port: number }).port, close: () => server.close() })));
}

export async function updateHeld({ sandbox, removeSandbox, configure, install, run, healthy, maintain, stop, check, stateDir, docsDir }: Helpers): Promise<void> {
  const box = sandbox("held");
  const between = await proxy();
  const cache = join(box.home, ".bun", "install", "cache");
  const marker = join(stateDir(box), "run", "gbrain-update.inprogress.json");
  const version = async () => (await run(box, ["gbrain-update"])).data?.current;
  const isServing = async () => {
    const { port } = JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8"));
    return fetch(`http://127.0.0.1:${port}/health`).then((response) => response.ok, () => false);
  };
  const pages = async () => {
    await stop(box);
    await Bun.sleep(4000);
    const listed = await makeGbrainRunner(makeCtx({ home: box.home })).run(["list", "--limit", "50"], { timeoutMs: 120_000 });
    await run(box, []);
    await healthy(box);
    return [...listed.stdout.matchAll(/^\s*(\S*(?:one|two|guide))\s/gm)].map((match) => match[1]).sort().join();
  };
  /** Asks for the update again (the same build) and follows it to its end. */
  const update = async (atMarker?: () => void) => {
    const before = (await run(box, ["gbrain-update"])).data?.lastResult?.at ?? null;
    const began = Date.now();
    await run(box, ["gbrain-update", "--force", "--apply", "--even-if-busy"]);
    let wasServing = true;
    for (let isMarked = false; Date.now() - began < 15 * 60_000; await Bun.sleep(100)) {
      if (!isMarked && existsSync(marker)) {
        isMarked = true;
        atMarker?.();
      }
      if (!isMarked && !(await isServing())) wasServing = false;
      const text = join(stateDir(box), "gbrain-update.json");
      const last = existsSync(text) ? (JSON.parse(readFileSync(text, "utf8")).lastResult ?? null) : null;
      if (last && last.at !== before) {
        const seconds = Math.round((Date.now() - began) / 1000);
        console.log(`    ${last.state} after ${seconds} s${last.failedPhase ? `, in the step "${last.failedPhase}"` : ""}, server stopped ${last.serverDownMs == null ? "never" : `${(last.serverDownMs / 1000).toFixed(1)} s`}\n      ${last.error}`);
        return { ...last, seconds, wasServing, isMarked };
      }
    }
    throw new Error("the update did not end within 15 minutes");
  };

  try {
    await configure(box);
    for (const name of ["one", "two"]) writeFileSync(join(docsDir(box), `${name}.md`), `# ${name}\n\nmade-up text of ${name}\n`);
    await install(box);
    await run(box, []);
    await healthy(box);
    await maintain(box);
    const before = await pages();
    const installed = JSON.stringify(await version());
    console.log(`    gbrain ${installed}; pages ${before}`);
    await run(box, ["config", "--set", `network.proxy=http://127.0.0.1:${between.port}`, "--apply"]);

    console.log("  the network answers nothing");
    rmSync(cache, { recursive: true, force: true });
    between.state.mode = "silent";
    const silent = await update();
    console.log(`      asked for and never answered: ${[...between.state.held].join(", ")}`);
    check(silent.state === "aborted" && silent.seconds >= 290 && silent.seconds < 420, "the check gives up after its five minutes");
    check(silent.wasServing && !silent.isMarked, "the server ran the whole time and nothing was moved");
    check(JSON.stringify(await version()) === installed, "the same gbrain is installed");

    console.log("  bun is turned away after the server was stopped");
    between.state.mode = "open";
    const failed = await update(() => {
      between.state.mode = "refusing";
      rmSync(cache, { recursive: true, force: true });
    });
    check(failed.state === "rolled_back" && failed.failedPhase === "install", "the install fails and the version before is put back");
    check(!existsSync(marker), "nothing is left half done");
    // The replaced brain goes only when the pages were counted on both sides
    check(!readdirSync(box.home).some((name) => name.includes("gbrain-dock-replaced")), "the pages were compared before the replaced brain went");
    // The doctor asks the network too
    between.state.mode = "open";
    await healthy(box);
    check(JSON.stringify(await version()) === installed, "the same gbrain is installed");
    check((await pages()) === before, "the pages are the same");

    console.log("  the network is back");
    check((await update()).state === "updated", "the same update goes through");
    check((await pages()) === before, "the pages are the same");
  } finally {
    await removeSandbox(box);
    between.close();
  }
}
