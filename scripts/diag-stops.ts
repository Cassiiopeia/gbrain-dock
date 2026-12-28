// Diagnosis only: does ending gbrain's server at once damage the built-in database, and does asking it to end first avoid that?
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import { serveCommand } from "../src/serve/server-options.ts";
import type { Box } from "./e2e.ts";

export async function diagStops(h: any): Promise<void> {
  const box: Box = h.sandbox("diag");
  await h.configure(box);
  const { writeFileSync } = await import("node:fs");
  for (let i = 1; i <= 40; i++) writeFileSync(join(h.docsDir(box), `page-${i}.md`), `# page ${i}\n\nmade-up text ${i}\n`);
  await h.install(box);
  await h.run(box, []);
  await h.healthy(box);
  await h.maintain(box);
  await h.stop(box);
  await Bun.sleep(5000);
  const ctx = makeCtx({ home: box.home });
  const runner = makeGbrainRunner(ctx);
  const where = runner.locate()!;
  const data = join(box.home, ".gbrain", "brain.pglite");
  const clean = join(box.home, "clean");
  const read = () => runner.run(["list", "--limit", "500"], { timeoutMs: 60_000, env: { GBRAIN_PGLITE_WAL_REPAIR: "off" } });
  const first = await read();
  console.log(`first read: exit ${first.exitCode} ${first.stdout.trim().split("\n").length}`);
  cpSync(data, clean, { recursive: true, filter: (from) => !from.endsWith(".sock") });
  const restore = () => {
    rmSync(data, { recursive: true, force: true });
    cpSync(clean, data, { recursive: true });
  };
  const signals = process.platform === "win32" ? ["SIGKILL"] : ["SIGKILL", "SIGTERM"];
  for (const signal of signals) for (const early of [true, false]) {
    let failed = 0;
    const took: number[] = [];
    restore();
    const rounds = 25;
    for (let i = 0; i < rounds; i++) {
      const { env, cmd } = serveCommand(ctx, 39181, where, null, { write() {}, setKnownSecrets() {}, rotateIfLarge() {} } as any);
      const child = Bun.spawn(cmd, { env: { ...env, GBRAIN_PGLITE_WAL_REPAIR: "off" }, stdout: "pipe", stderr: "pipe", cwd: join(box.home) });
      let said = "";
      void (async () => { for await (const part of child.stderr) said += new TextDecoder().decode(part); })();
      void (async () => { for await (const _ of child.stdout); })();
      const began = Date.now();
      let up = 0;
      const wait = early ? 100 + i * 80 : 60_000;
      while (Date.now() - began < wait && !up) {
        await Bun.sleep(40);
        if (!early && (await fetch("http://127.0.0.1:39181/health").then((r) => r.ok, () => false))) up = Date.now() - began;
      }
      if (!early) await Bun.sleep(i * 60);
      const asked = Date.now();
      child.kill(signal as any);
      const forced = setTimeout(() => child.kill("SIGKILL"), 15_000);
      await child.exited;
      clearTimeout(forced);
      took.push(Date.now() - asked);
      await Bun.sleep(300);
      const got = await read();
      const pages = got.stdout.trim().split("\n").length;
      const bad = got.exitCode !== 0;
      if (bad) {
        failed++;
        console.log(`  round ${i} after ${asked - began} ms: exit ${got.exitCode}: ${(got.stderr || got.stdout).slice(0, 700).replace(/\n/g, " / ")}`);
        console.log(`    data: ${existsSync(data) ? readdirSync(data).join(" ") : "gone"}`);
        const plan = await runner.run(["pglite-repair", "--dry-run", "--json"], { timeoutMs: 60_000 });
        console.log(`    repair says: ${(plan.stdout || plan.stderr).slice(0, 900).replace(/\n/g, " ")}`);
        restore();
      } else if (i === 0 || said.includes("Error")) console.log(`  round ${i} after ${asked - began} ms: ${pages} pages ${said.includes("Error") ? said.slice(0, 300) : ""}`);
    }
    console.log(`RESULT ${signal} ${early ? "while it starts" : "once it is up"}: ${failed} of ${rounds} left a database that does not open; the end took ${Math.min(...took)}-${Math.max(...took)} ms`);
  }
  await h.removeSandbox(box);
}
