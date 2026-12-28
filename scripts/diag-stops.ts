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
  const read = () => runner.run(["list", "--limit", "500"], { timeoutMs: 60_000, });
  const first = await read();
  console.log(`first read: exit ${first.exitCode} ${first.stdout.trim().split("\n").length}`);
  cpSync(data, clean, { recursive: true, filter: (from) => !from.endsWith(".sock") });
  const restore = () => {
    rmSync(data, { recursive: true, force: true });
    cpSync(clean, data, { recursive: true });
  };
  const signals = [process.env.DIAG_SIGNAL ?? "SIGKILL"];
  for (const signal of signals) for (const early of [true]) {
    let failed = 0;
    const took: number[] = [];
    restore();
    const rounds = 420;
    for (let i = 0; i < rounds; i++) {
      const { env, cmd } = serveCommand(ctx, 39181, where, null, { write() {}, setKnownSecrets() {}, rotateIfLarge() {} } as any);
      const child = Bun.spawn(cmd, { env: { ...env }, stdout: "pipe", stderr: "pipe", cwd: join(box.home) });
      let said = "";
      void (async () => { for await (const part of child.stderr) said += new TextDecoder().decode(part); })();
      void (async () => { for await (const _ of child.stdout); })();
      const began = Date.now();
      let up = 0;
      const wait = early ? 120 + ((i * 37) % 900) : 60_000;
      while (Date.now() - began < wait && !up) {
        await Bun.sleep(3);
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
      const bad = got.exitCode !== 0 || pages !== first.stdout.trim().split("\n").length;
      if (bad) {
        failed++;
        console.log(`  round ${i} after ${asked - began} ms: exit ${got.exitCode}: ${(got.stderr || got.stdout).slice(0, 700).replace(/\n/g, " / ")}`);
        console.log(`    data: ${existsSync(data) ? readdirSync(data).join(" ") : "gone"}`);
        const plan = await runner.run(["pglite-repair", "--dry-run", "--json"], { timeoutMs: 60_000 });
        console.log(`    repair says: ${(plan.stdout || plan.stderr).slice(0, 900).replace(/\n/g, " ")}`);
        const { readFileSync } = await import("node:fs");
        console.log(`    wal: ${readdirSync(join(data, "pg_wal")).join(" ")}; pg_control ${readFileSync(join(data, "global", "pg_control")).subarray(0, 100).toString("hex")}`);
        const hash = /"plan_hash":\s*"([^"]+)"/.exec(plan.stdout)?.[1];
        const mended = await runner.run(["pglite-repair", "--yes", ...(hash ? ["--expect", hash] : []), "--json"], { timeoutMs: 60_000 });
        console.log(`    repaired: exit ${mended.exitCode} ${(mended.stdout || mended.stderr).slice(0, 900).replace(/\n/g, " ")}`);
        const again = await read();
        console.log(`    read after the repair: exit ${again.exitCode}, ${again.stdout.trim().split("\n").length} pages ${again.stderr.slice(0, 200)}`);
        restore();
      } else if (i === 0 || said.includes("Error")) console.log(`  round ${i} after ${asked - began} ms: ${pages} pages ${said.includes("Error") ? said.slice(0, 300) : ""}`);
    }
    console.log(`RESULT ${signal} ${early ? "while it starts" : "once it is up"}: ${failed} of ${rounds} left a database that does not open; the end took ${Math.min(...took)}-${Math.max(...took)} ms`);
  }
  await h.removeSandbox(box);
}
