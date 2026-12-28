// The repair-rests case of e2e.ts: a rules block that is gone is not asked for again by the automatic repair every five minutes.
// Claude Code's block is taken out through gbrain, which records it and writes none afterwards; Codex's is deleted by hand.
// Then the program runs for a quarter of an hour and its log is read. Neither AI tool is needed, only its settings folder.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appLogPath } from "../src/core/app-log.ts";
import type { Helpers } from "./e2e-network-folder.ts";

const MINUTES = 16;

export async function repairRests({ sandbox, removeSandbox, configure, install, run, healthy, check, stateDir }: Helpers): Promise<void> {
  const box = sandbox("rests");
  const files = { "Claude Code": join(box.home, ".claude", "CLAUDE.md"), Codex: join(box.home, ".codex", "AGENTS.md") };
  const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  const show = (when: string) => {
    for (const [tool, file] of Object.entries(files)) console.log(`    ${when}, ${tool}: ${read(file).length} characters, gbrain block ${/gbrain/i.test(read(file)) ? "there" : "absent"}`);
  };
  const log = appLogPath({ stateDir: stateDir(box) });
  try {
    for (const file of Object.values(files)) {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, "My own rule: answer briefly.\n");
    }
    await configure(box);
    await install(box);
    await run(box, ["harness", "apply", "--apply"]);
    await run(box, []);
    await healthy(box);
    show("connected");
    check(Object.values(files).every((file) => /gbrain/i.test(read(file))), "both tools have the block");

    const launcher = [join(box.home, ".bun", "bin", "gbrain.exe"), join(box.home, ".bun", "bin", "gbrain")].find(existsSync)!;
    const removed = Bun.spawnSync([launcher, "setup", "claude-code", "--instructions-only", "--remove", "--json", "--gbrain-bin", launcher.replaceAll("\\", "/")], {
      env: { ...process.env, HOME: box.home, USERPROFILE: box.home, CLAUDE_CONFIG_DIR: undefined },
    });
    console.log(`    gbrain setup claude-code --instructions-only --remove: ${removed.stdout.toString().replace(/\s+/g, " ").slice(0, 600)} ${removed.stderr.toString().slice(-300)}`);
    writeFileSync(files.Codex, "My own rule: answer briefly.\n");
    show("taken out");
    const taken = Object.values(files).map(read);

    const before = read(log).length;
    await Bun.sleep(MINUTES * 60_000);
    const added = read(log).slice(before).split(/\r?\n/);
    const repairs = added.filter((line) => line.includes("automatic repair"));
    console.log(`    gbrain-dock.log, ${MINUTES} minutes, ${added.length} lines, automatic repairs: ${repairs.length}`);
    for (const line of repairs) console.log(`      ${line}`);
    show(`${MINUTES} minutes later`);
    check(repairs.length <= 1, "the automatic repair does not come back every five minutes");
    check(Object.values(files).every((file, i) => read(file) === taken[i]), "what was taken out stays out, and the person's own rule is as it was");
    await healthy(box);
  } finally {
    await removeSandbox(box);
  }
}
