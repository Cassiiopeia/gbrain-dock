// The own-gbrain case of e2e.ts (Windows): a person who runs gbrain from a git clone, with a gbrain.cmd on the PATH, installs
// GBrain-Dock. It has to use that copy, never put a second one beside it, never update it, and leave it alone when removed.
// The real install is used, because a --home run does not read the PATH: only on a throwaway machine (GBRAIN_DOCK_E2E_REAL=1).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { EXISTING_GBRAIN_JOBS } from "../src/onboarding/existing-gbrain-choice.ts";
import { keepLogs } from "./e2e-logs.ts";
import type { Helpers } from "./e2e-network-folder.ts";
import type { Box } from "./e2e.ts";

const must = (command: string[], cwd?: string): string => {
  const done = Bun.spawnSync(command, { cwd, env: { ...process.env }, stdout: "pipe", stderr: "pipe" });
  if (done.exitCode !== 0) throw new Error(`${command.join(" ")} exited ${done.exitCode}: ${done.stdout}${done.stderr}`.slice(0, 1500));
  return done.stdout.toString().trim();
};

export async function ownGbrain({ exe, configure, install, run, healthy, maintain, stop, check, stateDir }: Helpers & { exe: string }): Promise<void> {
  if (process.env.GBRAIN_DOCK_E2E_REAL !== "1") throw new Error("this case changes this user profile: set GBRAIN_DOCK_E2E_REAL=1 on a throwaway machine");
  const home = homedir();
  const programDir = join(process.env.LOCALAPPDATA!, "gbrain-dock");
  const packageDir = join(home, ".bun", "install", "global", "node_modules", "gbrain");
  const found = [programDir, join(home, ".gbrain-dock"), join(home, ".gbrain"), packageDir].filter(existsSync);
  if (found.length) throw new Error(`refused, this machine already has: ${found.join(", ")}`);

  const place = mkdtempSync(join(tmpdir(), "gbd own gbrain-"));
  const clone = join(place, "gbrain");
  const { channel, pinnedRef } = makeCtx().config.gbrain;
  must(["git", "clone", "--quiet", "--depth", "1", "--branch", channel, "https://github.com/garrytan/gbrain.git", clone]);
  must([process.execPath, "install", "--frozen-lockfile"], clone);
  const commands = join(place, "bin");
  mkdirSync(commands);
  writeFileSync(join(commands, "gbrain.cmd"), `@"${process.execPath}" "${join(clone, "src", "cli.ts")}" %*\r\n`);
  // What this case starts from now on finds it, as after a change of the PATH in Windows
  process.env.PATH = `${commands};${process.env.PATH}`;
  const cloned = () => `${must(["git", "rev-parse", "HEAD"], clone)} ${must(["git", "status", "--porcelain"], clone) || "clean"}`;
  const before = cloned();
  console.log(`    the person's gbrain: ${must(["cmd.exe", "/c", "gbrain", "--version"])} (${channel}, ${before}); GBrain-Dock would install ${pinnedRef}`);

  const box: Box = { home, real: true, exe: join(place, "gbrain-dock.exe") };
  copyFileSync(exe, box.exe);
  try {
    await run(box, []);
    await configure(box);
    const plan = await run(box, ["setup", "--install"]);
    const steps = (plan.data?.steps ?? []).filter((step: any) => /gbrain/i.test(`${step.id} ${step.label}`));
    for (const step of steps) console.log(`    planned: ${step.id}, ${step.kind}: ${step.detail}`);
    check(!steps.some((step: any) => step.id === "gbrain-install"), "no second gbrain is planned");
    await install(box);
    check(!existsSync(packageDir), "none is installed either");

    // Nothing touches the person's gbrain before they answered on the screen about it
    const { data: { checks } } = await run(box, ["doctor"], { allowFail: true });
    check(checks.filter((item: any) => !item.ok).map((item: any) => item.id).join() === "server", "only the server is off, until the person says how to use it");
    const serverLog = readFileSync(join(stateDir(box), "logs", "gbrain-server.log"), "utf8");
    check(serverLog.includes("jobs held:"), "the background jobs are off until then too");
    const { uiPort } = JSON.parse(readFileSync(join(stateDir(box), "run", "serve.json"), "utf8"));
    const headers = { "x-gbrain-dock-token": readFileSync(join(stateDir(box), "run", "ui-token"), "utf8").trim(), "content-type": "application/json" };
    const answer: any = await (await fetch(`http://127.0.0.1:${uiPort}/api/v1/existing-gbrain/choose`, { method: "POST", headers, body: JSON.stringify({ choice: "use-as-is", jobs: EXISTING_GBRAIN_JOBS }) })).json();
    console.log(`    answered "use it as it is": ${JSON.stringify(answer.data ?? answer).slice(0, 700)}`);
    await healthy(box);
    const last = await maintain(box);
    check(!last.issues.length && last.steps.some((step: any) => step.name === "import" && step.result === "ok"), `documents are imported with it (${last.issues.join("; ") || "no problems"})`);

    const { port } = JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8"));
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).text();
    console.log(`    the server: ${health.slice(0, 200)}`);
    const servers = must(["powershell.exe", "-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'cli\\.ts.* serve' } | ForEach-Object { $_.CommandLine }"]);
    console.log(`    started as: ${servers}`);
    check(servers.includes(join(clone, "src", "cli.ts")), "the server runs from the clone");

    const update = await run(box, ["gbrain-update", "--force", "--apply", "--even-if-busy"], { allowFail: true });
    console.log(`    asked to update it: exit ${update.exit}, ${update.code}: ${update.error?.message ?? update.summary}`);
    check(update.exit !== 0 && !existsSync(packageDir) && cloned() === before, "it is not updated or replaced");

    await run(box, ["uninstall", "--apply", "--remove-data", "--remove-brain", "--remove-backups"]);
    for (let i = 0; i < 60 && existsSync(join(programDir, "gbrain-dock.exe")); i++) await Bun.sleep(1000);
    check(!existsSync(join(programDir, "gbrain-dock.exe")), "GBrain-Dock is removed");
    check(cloned() === before, "the clone is as it was");
    console.log(`    after the removal: ${must(["cmd.exe", "/c", "gbrain", "--version"])}`);
  } catch (error) {
    await keepLogs(home, stateDir(box));
    throw error;
  } finally {
    await stop(box);
    try {
      rmSync(place, { recursive: true, force: true });
    } catch (error) {
      console.log(`    note: could not delete ${place}: ${error}`);
    }
  }
}
