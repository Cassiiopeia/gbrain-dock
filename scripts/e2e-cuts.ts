// The cuts case of e2e.ts (Windows): a full disk, and the power going off in the middle of a gbrain update and of a removal.
// A cut is every process of the program ended at once, at a point seen on the disk. Then the program is started again the way
// a person does it and the pages are read back. The real install is used, because a removal is refused in a --home run:
// only a throwaway machine (GBRAIN_DOCK_E2E_REAL=1), and never one that already has an install or a brain.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import { keepLogs } from "./e2e-logs.ts";
import type { Box, run as runProgram } from "./e2e.ts";

export interface Helpers {
  exe: string;
  removeSandbox(box: Box): Promise<void>;
  configure(box: Box): Promise<void>;
  install(box: Box): Promise<void>;
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  maintain(box: Box): Promise<any>;
  stop(box: Box): Promise<void>;
  check(condition: unknown, what: string): void;
  docsDir(box: Box): string;
}

export interface RealMachine {
  box: Box;
  home: string;
  /** ~/.gbrain-dock */
  state: string;
  /** ~/.gbrain */
  brainHome: string;
  programDir: string;
  start(): Promise<void>;
  /** Fails when a page is missing; the program is running again afterwards. */
  samePages(when: string): Promise<void>;
  api(method: string, path: string, body?: unknown): Promise<any>;
}

const PAGES = 40;
/** What is left of the disk while it is "full": enough for a log line, not for a copy of a brain. */
const FREE_BYTES_WHEN_FULL = 6_000_000;

export const quiet = (command: string[]) => Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" });

/** Every process of the program, gbrain included, ended without a word: what a power cut leaves is what is on the disk. */
export function cutPower(first: { kill(signal: number): void } | null): void {
  first?.kill(9);
  quiet(["taskkill.exe", "/F", "/IM", "gbrain-dock.exe", "/IM", "gbrain.exe"]);
  // This script is a bun too
  quiet(["taskkill.exe", "/F", "/FI", "IMAGENAME eq bun.exe", "/FI", `PID ne ${process.pid}`]);
}

export const countFiles = (folder: string): number => {
  try {
    return readdirSync(folder, { recursive: true }).length;
  } catch {
    // Being written or moved right now
    return 0;
  }
};

/** The installed program of this machine with a brain of forty pages, and what the cases of a cut need of it. */
export async function onRealMachine({ exe, configure, install, run, healthy, maintain, stop, check, docsDir }: Helpers, body: (at: RealMachine) => Promise<void>): Promise<void> {
  if (process.env.GBRAIN_DOCK_E2E_REAL !== "1") throw new Error("this case changes this user profile: set GBRAIN_DOCK_E2E_REAL=1 on a throwaway machine");
  const home = homedir();
  const state = join(home, ".gbrain-dock");
  const brainHome = join(home, ".gbrain");
  const programDir = join(process.env.LOCALAPPDATA!, "gbrain-dock");
  const found = [programDir, state, brainHome].filter(existsSync);
  if (found.length) throw new Error(`refused, this machine already has: ${found.join(", ")}`);

  const downloads = mkdtempSync(join(tmpdir(), "gbd e2e cuts-"));
  const box: Box = { home, real: true, exe: join(downloads, "gbrain-dock.exe") };
  copyFileSync(exe, box.exe);

  const start = async () => {
    const asked = Date.now();
    await run(box, []);
    console.log(`    started in ${Math.round((Date.now() - asked) / 1000)} s`);
    await healthy(box);
  };
  /** The pages, read by gbrain itself with the program stopped. */
  const readPages = async (): Promise<string[]> => {
    await stop(box);
    await Bun.sleep(4000);
    const listed = await makeGbrainRunner(makeCtx({ home })).run(["list", "--limit", "500"], { timeoutMs: 120_000 });
    return [...listed.stdout.matchAll(/^\s*(\S*page-\d+)\s/gm)].map((match) => match[1]!).sort();
  };
  const samePages = async (when: string) => {
    const now = await readPages();
    check(now.join() === pages.join(), `${when}: all ${pages.length} pages are there (${now.length})`);
    await start();
  };
  const api = async (method: string, path: string, body?: unknown): Promise<any> => {
    const { uiPort } = JSON.parse(readFileSync(join(state, "run", "serve.json"), "utf8"));
    const headers = { "x-gbrain-dock-token": readFileSync(join(state, "run", "ui-token"), "utf8").trim(), "content-type": "application/json" };
    return (await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).json();
  };

  let pages: string[] = [];
  try {
    await run(box, []);
    await configure(box);
    mkdirSync(docsDir(box), { recursive: true });
    for (let i = 1; i <= PAGES; i++) writeFileSync(join(docsDir(box), `page-${i}.md`), `# page ${i}\n\nmade-up text ${i}\n`);
    await install(box);
    await healthy(box);
    await maintain(box);
    pages = await readPages();
    check(pages.length === PAGES, `${PAGES} pages to begin with (${pages.length})`);
    await start();
    await body({ box, home, state, brainHome, programDir, start, samePages, api });
  } catch (e) {
    await keepLogs(home, state);
    throw e;
  } finally {
    await stop(box);
    rmSync(downloads, { recursive: true, force: true });
  }
}

export async function cuts(helpers: Helpers): Promise<void> {
  await onRealMachine(helpers, (at) => cutUpdateAndRemoval(helpers, at));
}

async function cutUpdateAndRemoval({ exe, removeSandbox, configure, install, run, stop, check }: Helpers, { box, home, state, brainHome, programDir, start, samePages, api }: RealMachine): Promise<void> {
  const table: string[] = [];
  /** Folders of the profile that belong to the program or the brain, the ones set aside included. */
  const left = () => {
    const names = [...readdirSync(home), ...(existsSync(brainHome) ? readdirSync(brainHome).map((name) => `.gbrain/${name}`) : [])];
    const brain = names.filter((name) => /^\.gbrain(\/brain|\.)|gbrain-dock-(copying|deleting)/.test(name));
    return `brain: ${brain.join(", ") || "none"}; settings: ${existsSync(join(state, "config.json")) ? "there" : "gone"}; program: ${existsSync(join(programDir, "gbrain-dock.exe")) ? "there" : "gone"}`;
  };
  const uninstallBackups = () => readdirSync(home).filter((name) => name.startsWith("gbrain-dock-uninstall-backup-")).sort();
  const aside = (word: string) => [home, brainHome].some((folder) => existsSync(folder) && readdirSync(folder).some((name) => name.includes(`gbrain-dock-${word}`)));

  const fullDisk = async () => {
    const filler = join(tmpdir(), "gbd-filler.bin");
    const disk = statfsSync(home);
    const size = Number(disk.bavail) * Number(disk.bsize) - FREE_BYTES_WHEN_FULL;
    const made = quiet(["fsutil.exe", "file", "createnew", filler, String(size)]);
    if (made.exitCode !== 0) throw new Error(`fsutil: ${made.stdout}${made.stderr}`);
    const before = countFiles(brainHome);
    // A plain folder name: PostgreSQL refuses one in another script before it looks at the disk
    const other: Box = { home: mkdtempSync(join(tmpdir(), "gbd-e2e-full-")), real: false, exe };
    try {
      const now = statfsSync(home);
      console.log(`    the disk has ${Math.round((Number(now.bavail) * Number(now.bsize)) / 1e6)} MB left`);

      const removal = await run(box, ["uninstall", "--apply", "--remove-data", "--remove-brain"], { allowFail: true });
      console.log(`    uninstall: exit ${removal.exit}, ${removal.code}: ${removal.error?.message ?? removal.summary}`);
      check(removal.exit !== 0 && removal.code === "not_enough_disk_space", "a removal with the data is refused");
      check(existsSync(join(programDir, "gbrain-dock.exe")) && existsSync(join(state, "config.json")) && countFiles(brainHome) >= before, "nothing was deleted");
      check(!uninstallBackups().length, "no half copy is left");

      const setup = await run(other, ["private-server", "setup", "--apply"], { allowFail: true });
      console.log(`    private-server setup: exit ${setup.exit}, ${setup.code}: ${setup.error?.message ?? setup.summary}`);
      check(setup.exit !== 0 && setup.code === "not_enough_disk_space", "PostgreSQL on this computer is refused before the download");

      const backupFolders = () => (existsSync(join(state, "backups")) ? readdirSync(join(state, "backups")) : []);
      const earlier = backupFolders().join();
      await api("POST", "/backup/create", {});
      let last: any = null;
      for (let i = 0; i < 60 && !["done", "failed"].includes(last?.phase); i++, await Bun.sleep(1000)) last = (await api("GET", "/backup")).data?.run;
      console.log(`    backup: ${JSON.stringify(last)?.slice(0, 500)}`);
      check(last?.phase === "failed", "a backup is refused");
      check(backupFolders().join() === earlier, "no half backup is left");
    } finally {
      rmSync(filler, { force: true });
      await removeSandbox(other);
    }
    await samePages("with room again");
    table.push("full disk | removal, backup, PostgreSQL setup | each refused with `not_enough_disk_space` or its reason, nothing changed | all pages");
  };

  /** Starts a reinstall of gbrain and ends everything `after` milliseconds after its journal was written. */
  const cutUpdate = async (after: number) => {
    const marker = join(state, "run", "gbrain-update.inprogress.json");
    const { pid } = JSON.parse(readFileSync(join(state, "run", "serve.json"), "utf8"));
    const began = Date.now();
    let asked: Promise<unknown> = Promise.resolve();
    // The new version is fetched and tried first. bun hangs there now and then; gbrain-dock gives up after five minutes and is asked again
    for (let attempt = 1; attempt <= 3 && !existsSync(marker); attempt++) {
      const since = Date.now();
      asked = run(box, ["gbrain-update", "--force", "--apply", "--even-if-busy"], { allowFail: true });
      let gaveUp: any = null;
      for (let turn = 1; !existsSync(marker) && !gaveUp && Date.now() - since < 6 * 60_000; turn++) {
        await Bun.sleep(2);
        const last = turn % 1000 ? null : (await api("GET", "/gbrain/update")).data?.lastResult;
        if (last?.state === "aborted" && Date.parse(last.at) >= since) gaveUp = last;
      }
      if (!existsSync(marker)) console.log(`      attempt ${attempt}: ${gaveUp?.error ?? "no answer in 6 min"}`);
    }
    check(existsSync(marker), `the update has begun (${Math.round((Date.now() - began) / 1000)} s)`);
    await Bun.sleep(after);
    const isUnderWay = existsSync(marker);
    cutPower({ kill: () => void quiet(["taskkill.exe", "/F", "/PID", String(pid)]) });
    await asked;
    const was = left();
    await Bun.sleep(2000);
    await start();
    const result = (await run(box, ["gbrain-update"])).data?.lastResult;
    console.log(`    cut ${after} ms into the update (${isUnderWay ? "under way" : "already finished"}); ${was}\n      after the next start: ${result?.state}: ${result?.error ?? ""}`);
    check(!existsSync(marker), "the journal is settled");
    await samePages(`update cut after ${after} ms`);
    table.push(`gbrain update, ${after} ms after its journal${isUnderWay ? "" : " (finished before the cut)"} | ${was} | ${result?.state} | all pages`);
  };

  /** Starts a removal with the data and ends everything as soon as `point` is seen on the disk. */
  const cutRemoval = async (label: string, point: () => boolean, isBrainKept: boolean) => {
    const known = uninstallBackups();
    const child = Bun.spawn([box.exe, "uninstall", "--apply", "--remove-data", "--remove-brain"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", env: { ...process.env, GBRAIN_DOCK_HEADLESS: "1" } });
    while (!point() && child.exitCode === null) await Bun.sleep(1);
    const isUnderWay = child.exitCode === null;
    cutPower(child);
    await child.exited;
    const copy = uninstallBackups().find((name) => !known.includes(name));
    const was = `${left()}; copy: ${copy ? `${countFiles(join(home, copy))} files` : "none"}`;
    console.log(`    cut ${label} (${isUnderWay ? "under way" : "already finished"}); ${was}`);
    check(isUnderWay, "the removal was still going");
    await Bun.sleep(2000);
    if (!isBrainKept) {
      // The person asked for the brain to go: the copy made first has to bring every page back
      check(copy, "the copy is there");
      await run(box, []);
      await configure(box);
      await install(box);
      await stop(box);
      const restored = await run(box, ["brain", "restore", "--from", join(home, copy!, "brain"), "--apply"], { allowFail: true });
      console.log(`      restore from the copy: exit ${restored.exit}, ${restored.error?.message ?? restored.summary}`);
    }
    await start();
    await samePages(`removal cut ${label}`);
    console.log(`      later: ${left()}`);
    table.push(`removal, ${label} | ${was} | ${isBrainKept ? "next start puts the brain back" : "restored from the copy"} | all pages; later ${left()}`);
  };

  console.log("  the disk is full");
  await fullDisk();
  console.log("  a gbrain update is cut off");
  for (const after of [0, 700, 2500, 6000]) await cutUpdate(after);
  console.log("  a removal is cut off");
  await cutRemoval("as the copy begins", () => aside("copying"), true);
  const whole = countFiles(brainHome);
  await cutRemoval("half way through the copy", () => uninstallBackups().some((name) => countFiles(join(home, name, "brain")) > whole / 3), true);
  await cutRemoval("as the brain is deleted", () => aside("deleting"), false);
  await cutRemoval("as the settings go", () => !existsSync(join(state, "config.json")), false);
  console.log(`\n    where | what the cut left | the next start | pages\n    ${table.join("\n    ")}`);
}
