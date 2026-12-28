// Diagnosis only: cuts the move at "copy", cancels, sets up again, until the built-in database no longer opens; lists who had it open.
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import { quiet } from "./e2e-cuts.ts";
import { brainIn } from "./e2e-cut-move.ts";

export async function diagMove(h: any): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "gbd-e2e-move-"));
  const lines: string[] = [];
  const seen = new Map<number, string>();
  let isOver = false;
  const say = (text: string) => lines.push(`${new Date().toISOString().slice(11, 23)} ${text}`);
  const watch = (async () => {
    while (!isOver) {
      const now = new Map<number, string>();
      for (const row of quiet(["ps", "-axo", "pid=,ppid=,command="]).stdout.toString().split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row);
        if (m && (/cli\.ts/.test(m[3]!) || /gbrain-dock.*serve/.test(m[3]!)) && !m[3]!.includes("e2e.ts")) now.set(Number(m[1]), `ppid ${m[2]} ${m[3]!.replaceAll(home, "~").replace(/\S*\/cli\.ts/, "cli.ts").slice(0, 160)}`);
      }
      for (const [pid, what] of now) if (!seen.has(pid)) { seen.set(pid, what); say(`+ ${pid} ${what}`); }
      for (const pid of [...seen.keys()]) if (!now.has(pid)) { seen.delete(pid); say(`- ${pid}`); }
      await Bun.sleep(40);
    }
  })();
  const report = async () => {
    console.log("    --- who ran, last 120 lines");
    console.log(lines.slice(-120).join("\n"));
    const data = join(home, ".gbrain", "brain.pglite");
    console.log(`    data: ${existsSync(data) ? readdirSync(data).map((name) => `${name}:${statSync(join(data, name), { throwIfNoEntry: false })?.size}`).join(" ") : "gone"}`);
    if (existsSync(join(data, "pg_wal"))) console.log(`    wal: ${readdirSync(join(data, "pg_wal")).join(" ")}`);
    if (existsSync(join(data, "global", "pg_control"))) console.log(`    pg_control: ${readFileSync(join(data, "global", "pg_control")).subarray(0, 120).toString("hex")}`);
    const runner = makeGbrainRunner(makeCtx({ home }));
    for (const args of [["pglite-repair", "--dry-run", "--json"], ["list", "--limit", "3"]]) {
      const said = await runner.run(args, { timeoutMs: 90_000 });
      console.log(`    ${args.join(" ")}: exit ${said.exitCode}: ${(said.stdout + said.stderr).slice(0, 2500)}`);
    }
    quiet(["cp", "-R", data, "/tmp/bad-brain"]);
  };
  try {
    const brain = await brainIn(home, h);
    for (let round = 1; round <= 15; round++) {
      say(`== round ${round}: move`);
      console.log(`  round ${round}`);
      try {
        await brain.move();
        await brain.at("copy", brain.cutPower);
        say("== cut");
        await Bun.sleep(2000);
        await brain.start();
        await brain.samePages("before any button");
        say("== button");
        console.log(`      ${await brain.settle("cancel")}`);
        say("== button done");
        await brain.samePages("after it");
      } catch (error) {
        console.log(`RESULT round ${round} failed: ${String(error).slice(0, 500)}`);
        await brain.stop();
        await Bun.sleep(3000);
        await report();
        throw error;
      }
    }
    console.log("RESULT 15 rounds, none failed");
    console.log(lines.slice(-90).join("\n"));
  } finally {
    isOver = true;
    await watch;
    await h.removeSandbox({ home, real: false, exe: h.exe });
  }
}
