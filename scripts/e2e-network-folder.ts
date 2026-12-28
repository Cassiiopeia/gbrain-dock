// The network-folder case of e2e.ts: documents chosen by a network path to this computer (\\localhost\C$\...) are imported,
// and imported again after they were left alone, changed, added and deleted. Windows only: other systems have no such path.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import type { Box, run as runProgram } from "./e2e.ts";

export interface Helpers {
  sandbox(name: string): Box;
  removeSandbox(box: Box): Promise<void>;
  configure(box: Box): Promise<void>;
  install(box: Box): Promise<void>;
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  maintain(box: Box): Promise<any>;
  stop(box: Box): Promise<void>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
  docsDir(box: Box): string;
}

export async function networkFolder({ sandbox, removeSandbox, configure, install, run, healthy, maintain, stop, check, stateDir, docsDir }: Helpers): Promise<void> {
  const box = sandbox("network");
  try {
    await configure(box);
    const local = docsDir(box);
    const shared = local.replace(/^([A-Za-z]):/, "\\\\localhost\\$1$");
    const page = (name: string, text: string) => writeFileSync(join(local, `${name}.md`), `# ${name}\n\n${text}\n`);
    for (const name of ["one", "two", "three"]) page(name, `made-up text of ${name}`);
    await run(box, ["config", "--set", `docsFolders=${JSON.stringify([{ path: shared, source: "common", extensions: [".md"] }])}`, "--apply"]);
    await install(box);
    await run(box, []);
    await healthy(box);

    const log = join(stateDir(box), "logs", "maintenance.log");
    let read = 0;
    const importAgain = async (label: string) => {
      const last = await maintain(box);
      const added = readFileSync(log, "utf8").slice(read);
      read += added.length;
      console.log(`    ${label}: ${JSON.stringify(last.steps)}`);
      for (const line of added.split(/\r?\n/).filter((text) => /gbrain import|"(imported|unchanged|errors)"|cannot be resolved/.test(text))) console.log(`      ${line.trim().slice(0, 400)}`);
      const steps = last.steps.filter((step: any) => step.name === "import");
      check(steps.every((step: any) => step.result !== "failed") && !last.issues.length, `${label}: the import has no failures (${last.issues.join("; ") || "none"})`);
    };
    await importAgain("first import from the network path");
    await importAgain("again, nothing changed");
    page("two", "made-up text of two, second edition");
    await importAgain("again, one file changed");
    page("four", "made-up text of four");
    rmSync(join(local, "three.md"));
    await importAgain("again, one file added and one deleted");

    // gbrain lets go of its database files a moment after the stop
    await stop(box);
    await Bun.sleep(5000);
    const gbrain = makeGbrainRunner(makeCtx({ home: box.home }));
    const listed = await gbrain.run(["list", "--limit", "50"], { timeoutMs: 120_000 });
    console.log(`    pages: ${listed.stdout.trim().replace(/\s*\n\s*/g, " | ").slice(0, 900)}`);
    const slugs = [...listed.stdout.matchAll(/^\s*(\S*(?:one|two|three|four|guide))\s/gm)].map((match) => match[1]);
    const text = async (name: string) => {
      const slug = slugs.find((candidate) => candidate.endsWith(name));
      return slug ? (await gbrain.run(["get", slug, "--source", "common"], { timeoutMs: 120_000 })).stdout : "";
    };
    check((await text("one")).includes("made-up text of one"), "the page of the file left alone reads as before");
    check((await text("two")).includes("second edition"), "the changed file's page has the new text");
    check((await text("four")).includes("made-up text of four"), "the added file has a page");
    console.log(`    the deleted file's page: ${(await text("three")) ? "still there" : "gone"}`);
  } finally {
    await removeSandbox(box);
  }
}
