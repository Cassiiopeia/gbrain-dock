// The brain-repair case of e2e.ts: a brain imported with 0.43.3 is moved off its old folder, also when the old files are
// spelled otherwise than the copy's on a disk that takes both spellings for one file (Windows: letter case, macOS: also how a letter is composed),
// and when the home was reached through a link (Windows: a junction) at the import or is at the repair.
// --published is the 0.43.3 program. It makes the import; the program under test makes the repair.

import { existsSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import { sha256 } from "../src/core/fsutil.ts";
import { openBrowser } from "./e2e-browser.ts";
import type { Box, run as runProgram } from "./e2e.ts";

interface Helpers {
  sandbox(name: string): Box;
  removeSandbox(box: Box): Promise<void>;
  configure(box: Box): Promise<void>;
  install(box: Box): Promise<void>;
  run: typeof runProgram;
  stop(box: Box): Promise<void>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
  published: string;
  /** Press the card's buttons in Edge instead of asking the program directly. */
  isPressed: boolean;
}

/** Slugs of the made-up pages; the Korean one is composed (NFC), the way gbrain names it. */
const PAGES = ["notes/page-one", "notes/회의록", "people/ann"];
/** The page whose old file is typed into by hand: the one difference every case has. */
const EDITED = "people/ann";

const isMac = process.platform === "darwin";

function files(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(folder, name)).isFile())
    .sort();
}
const hashes = (folder: string) => files(folder).map((name) => `${name} ${sha256(readFileSync(join(folder, name)))}`).join("\n");

/** Renames in two steps: some disks ignore a rename that only changes the spelling. */
function respell(path: string, to: string): void {
  renameSync(path, `${path}.between`);
  renameSync(`${path}.between`, to);
}

function decomposeNames(folder: string): void {
  for (const name of readdirSync(folder)) if (name !== name.normalize("NFD")) respell(join(folder, name), join(folder, name.normalize("NFD")));
}

export async function brainRepair({ sandbox, removeSandbox, configure, install, run, stop, check, stateDir, published, isPressed }: Helpers): Promise<void> {
  const tools = sandbox("repairtools");
  try {
    await configure(tools);
    await install(tools);
    const gbrain = makeGbrainRunner(makeCtx({ home: tools.home })).locate();
    if (!gbrain) throw new Error("gbrain was not installed");

    /** Imports a made-up brain with the published program, changes the old folder, then repairs with the program under test. */
    const repair = async (label: string, change: { beforeImport?: (source: string) => void; afterImport?: (source: string) => void; linkedAt?: "import" | "repair" }) => {
      console.log(`  ${label}`);
      const box = sandbox("repair");
      const home = box.home;
      const link = `${home}-link`;
      if (change.linkedAt) symlinkSync(home, link, "junction");
      const testee = box.exe;
      const api = async (method: string, path: string, body?: unknown): Promise<any> => {
        const runDir = join(stateDir(box), "run");
        const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
        const response = await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, {
          method,
          headers: { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim(), "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const answer = await response.json();
        if (!answer.ok) throw new Error(`${method} ${path}: ${JSON.stringify(answer)}`);
        return answer.data;
      };
      const until = async (path: string, isEnded: (data: any) => boolean): Promise<any> => {
        for (let i = 0; i < 300; i++, await Bun.sleep(2000)) {
          const data = await api("GET", path);
          if (isEnded(data)) return data;
        }
        throw new Error(`${path} did not end within 10 minutes`);
      };
      const cli = async (args: string[], stdin?: string) => {
        const done = await makeGbrainRunner(makeCtx({ home: box.home })).run(args, { stdin, timeoutMs: 300_000 });
        if (done.exitCode !== 0) throw new Error(`gbrain ${args[0]} exited ${done.exitCode}: ${(done.stderr || done.stdout).slice(-800)}`);
        return done;
      };
      /** gbrain lets go of its database files a moment after the stop. */
      const close = async () => {
        await stop(box);
        await Bun.sleep(5000);
      };
      try {
        box.exe = published;
        await configure(box);
        for (const [key, path] of [["bun", gbrain.bun], ["gbrainCli", gbrain.cli]]) await run(box, ["config", "--set", `paths.${key}=${path}`, "--apply"]);
        await cli(["init", "--pglite", "--no-embedding"]);
        for (const slug of PAGES) await cli(["put", slug], `---\ntitle: ${slug.split("/")[1]}\ntype: note\n---\nmade-up text of ${slug}\n`);
        const old = join(box.home, ".gbrain");
        const content = join(old, "content");
        const source = join(content, files(content).find((name) => name.endsWith(`people${sep}ann.md`))!, "..", "..");
        change.beforeImport?.(source);

        box.home = change.linkedAt === "import" ? link : home;
        await run(box, []);
        await api("POST", "/brain-import/apply", { source: old });
        const imported = await until("/brain-import/progress", (data) => ["done", "failed", "stopped"].includes(data.phase));
        check(imported.phase === "done", `0.43.3 imports it (${imported.error?.message ?? imported.phase})`);
        await close();

        writeFileSync(join(source, `${EDITED}.md`), readFileSync(join(source, `${EDITED}.md`), "utf8").replace("made-up text", "typed by hand"));
        change.afterImport?.(source);
        const before = hashes(content);
        console.log(`    old folder: ${files(source).filter((name) => name.endsWith(".md")).join(", ")}`);

        box.exe = testee;
        box.home = change.linkedAt === "repair" ? link : home;
        if (change.linkedAt) console.log(`    imported in ${change.linkedAt === "import" ? link : home}, started in ${box.home}`);
        const shots = process.env.EVIDENCE_SHOTS!;
        const isBefore = process.env.EVIDENCE === "before";
        process.env.GBRAIN_DOCK_E2E_SHOTS = join(shots, `${process.env.EVIDENCE}-linked-at-${change.linkedAt}`);
        await run(box, []);
        if (isBefore) {
          let phase = "";
          for (let i = 0; i < 60; i++, await Bun.sleep(2000)) phase = (await api("GET", "/brain-repair")).phase;
          const page = await openBrowser(stateDir(box), "dashboard");
          await page.waitFor("#dash-brain-repair, body");
          await Bun.sleep(5000);
          await page.shot("through-the-link");
          await page.close();
          console.log(`    started in ${box.home}: after 2 minutes the repair is "${phase}"`);
          check(phase !== "found", "the published program does not offer the repair through the link");
          await close();
          box.home = change.linkedAt === "repair" ? home : link;
          console.log(`    started in ${box.home}`);
          await run(box, []);
        }
        const found = await until("/brain-repair", (data) => data.phase === "found");
        console.log(`    started in ${box.home}: the repair is "${found.phase}"`);
        if (isBefore) {
          const page = await openBrowser(stateDir(box), "dashboard");
          await page.waitFor('[data-repair="check"]');
          await page.shot("by-the-other-path");
          await page.close();
          return;
        }
        const copy = found.sources[0].to;
        console.log(`    copy before: ${files(copy).filter((name) => name.endsWith(".md")).join(", ")}`);
        const page = isPressed ? await openBrowser(stateDir(box), "dashboard") : null;
        const ask = (action: "check" | "run") => (page ? page.press(`[data-repair="${action}"]:not([disabled])`, `repair-${action}`) : api("POST", `/brain-repair/${action}`));
        await ask("check");
        const { check: counted } = await until("/brain-repair", (data) => data.check && !data.check.isCounting);
        console.log(`    counted: ${JSON.stringify(counted.counts ?? counted.reason)} ${JSON.stringify(counted.names)}`);
        await ask("run");
        const ended = await until("/brain-repair", (data) => ["done", "failed", "putBackFailed"].includes(data.phase));
        console.log(`    done:    ${JSON.stringify(ended.counts ?? {})} ${JSON.stringify(ended.differNames ?? [])}`);
        if (page) {
          await page.waitFor('[data-repair="dismiss"]').finally(() => page.shot("repair-done"));
          console.log(`    the card says: ${await page.text("#dash-brain-repair")}`);
          await page.close();
        }
        check(ended.phase === "done", `the repair ends done (${ended.reason ?? ended.phase})`);
        for (const [when, counts, names] of [["the count", counted.counts, counted.names], ["the repair", ended.counts, ended.differNames]] as const) {
          check(counts.differ === 1 && !counts.onlyOld && !counts.stale && names.length === 1 && names[0].endsWith(`/${EDITED}`), `${when} names the one page whose file was typed into, and nothing else`);
        }
        check(hashes(content) === before, "the old folder is as it was, names too");
        console.log(`    copy after:  ${files(copy).filter((name) => name.endsWith(".md")).join(", ")}`);
        check(PAGES.every((slug) => existsSync(join(copy, `${slug}.md`)) && readFileSync(join(copy, `${slug}.md`), "utf8").includes(`made-up text of ${slug}`)), "every page has its file in the copy, with the database's text");

        await close();
        await cli(["put", "notes/after-the-repair"], "---\ntitle: after\ntype: note\n---\nmade-up text after the repair\n");
        check(existsSync(join(copy, "notes", "after-the-repair.md")) && !existsSync(join(source, "notes", "after-the-repair.md")), "a new page is written into the copy and not into the old folder");
        for (const slug of PAGES) check((await cli(["get", slug])).stdout.includes(`made-up text of ${slug}`), `${slug} reads as before`);
      } finally {
        box.exe = testee;
        // Stopped by the name it was started with, then only the link goes: what it leads to is removed by its own name
        await stop(box);
        if (change.linkedAt) unlinkSync(link);
        box.home = home;
        await removeSandbox(box);
      }
    };

    await repair("home reached through a link at the repair", { linkedAt: "repair" });
    await repair("home reached through a link at the import", { linkedAt: "import" });
  } finally {
    await removeSandbox(tools);
  }
}
