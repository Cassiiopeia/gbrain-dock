// The cut-move and full-move cases of e2e.ts (macOS, where the move is offered): a brain on its way to the program's own PostgreSQL and back
// meets a power cut, a database that dies under the command, and a full disk. A cut ends every process of this folder at once,
// PostgreSQL included, at the step the program itself reports; then the program is started again and the pages are read back.

import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statfsSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { makeGbrainRunner } from "../src/core/gbrain.ts";
import type { MoveBackStep } from "../src/database/move-back.ts";
import type { MoveStep } from "../src/database/move.ts";
import { quiet, type Helpers as CutHelpers } from "./e2e-cuts.ts";

type Helpers = CutHelpers & { stateDir(box: { home: string; real: boolean; exe: string }): string };

const PAGES = 40;
const FREE_BYTES_WHEN_FULL = 6_000_000;
/** Little enough that the rest is written within the step that is waited for. */
const FREE_BYTES_BEFORE_MOVE = 150_000_000;
/** The way back asks for 524 MB at its start. */
const FREE_BYTES_REFUSED = 300_000_000;
const FREE_BYTES_ALLOWED = 600_000_000;
const VOLUME = "gbd-e2e-disk";
const ENDED = ["done", "failed", "idle"];

const freeBytes = (folder: string) => {
  const disk = statfsSync(folder);
  return Number(disk.bavail) * Number(disk.bsize);
};

/** Every process whose command names this folder, and all they started: PostgreSQL's own helpers do not name it. */
function processesOf(home: string, isWanted: (command: string) => boolean = () => true): number[] {
  const rows = quiet(["ps", "-axo", "pid=,ppid=,command="]).stdout.toString().split("\n").map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter((row) => row !== null);
  const found = new Set(rows.filter((row) => row[3]!.includes(home) && isWanted(row[3]!)).map((row) => Number(row[1])));
  for (let before = -1; before !== found.size; ) {
    before = found.size;
    for (const row of rows) if (found.has(Number(row[2]))) found.add(Number(row[1]));
  }
  found.delete(process.pid);
  return [...found];
}

function kill(pids: number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It ended with the one before it
    }
  }
}

/** A brain of forty pages in this folder, and what the cases need of it. */
async function brainIn(home: string, { exe, configure, install, run, healthy, maintain, stop, check, docsDir, stateDir }: Helpers) {
  const box = { home, real: false, exe };
  const state = stateDir(box);
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const { uiPort } = JSON.parse(readFileSync(join(state, "run", "serve.json"), "utf8"));
    const headers = { "x-gbrain-dock-token": readFileSync(join(state, "run", "ui-token"), "utf8").trim(), "content-type": "application/json" };
    return (await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).json();
  };
  const ask = async (path: string, body: unknown = {}): Promise<any> => {
    const answer = await call("POST", path, body);
    if (!answer.ok) throw new Error(`${path}: ${JSON.stringify(answer).slice(0, 600)}`);
    return answer.data;
  };
  const view = async (): Promise<any> => (await call("GET", "/database")).data;
  /** Polled until it holds; no answer while the program starts again is no answer yet. */
  const until = async (what: string, isTrue: (data: any) => boolean, path = "/database", minutes = 10): Promise<any> => {
    let last: any = null;
    for (const deadline = Date.now() + minutes * 60_000; Date.now() < deadline; await Bun.sleep(500)) {
      last = await call("GET", path).then((answer) => answer.data, () => null);
      if (last && isTrue(last)) return last;
    }
    throw new Error(`${what}: not within ${minutes} minutes: ${JSON.stringify(last)?.slice(0, 600)}`);
  };
  const ended = () => until("the job ends", (data) => ENDED.includes(data.run.phase));
  /** On the way back the folder is set aside and made anew: between the two there is no settings file. */
  const engine = (): string => {
    const file = join(home, ".gbrain", "config.json");
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).engine ?? "pglite") : "neither yet, the folder is set aside";
  };
  const start = async () => {
    await run(box, []);
    await until("the program answers", () => true, "/database", 3);
  };
  /** Read by gbrain itself. The built-in database has one reader, so the program is stopped for it. */
  const readPages = async (): Promise<string[]> => {
    const isBuiltIn = engine() !== "postgres";
    if (isBuiltIn) {
      await stop(box);
      await Bun.sleep(3000);
    }
    const listed = await makeGbrainRunner(makeCtx({ home })).run(["list", "--limit", "500"], { timeoutMs: 120_000 });
    if (isBuiltIn) await start();
    return [...listed.stdout.matchAll(/^\s*(\S*page-\d+)\s/gm)].map((match) => match[1]!).sort();
  };

  await configure(box);
  for (let i = 1; i <= PAGES; i++) writeFileSync(join(docsDir(box), `page-${i}.md`), `# page ${i}\n\nmade-up text ${i}, see [[page-${(i % PAGES) + 1}]]\n`);
  await install(box);
  await run(box, []);
  await healthy(box);
  await maintain(box);
  const pages = await readPages();
  check(pages.length === PAGES, `${PAGES} pages to begin with (${pages.length})`);

  const samePages = async (when: string, wanted?: "pglite" | "postgres") => {
    const now = await readPages();
    check(now.join() === pages.join(), `${when}: all ${pages.length} pages are there (${now.length}), in ${engine()}`);
    if (wanted) check(engine() === wanted, `the brain is in ${wanted}`);
  };

  /** Sets up the program's own PostgreSQL (once), and has the move planned. */
  const plan = async (): Promise<string> => {
    for (let attempt = 1; ; attempt++) {
      await ask("/database/private/setup");
      const { run: made } = await until("PostgreSQL is ready", (data) => ["ready", "failed"].includes(data.run.phase), "/database/private", 15);
      if (made.phase === "failed") throw new Error(`PostgreSQL was not set up: ${JSON.stringify(made)}`);
      if (!made.plan.blockers.length) return made.plan.planHash;
      console.log(`    gbrain says first: ${made.plan.blockers.join("; ").slice(0, 300)}`);
      if (attempt > 2) throw new Error("the move stays refused");
      await ask("/database/link-pages");
    }
  };
  const move = async (beforeStart?: () => void) => {
    const planHash = await plan();
    beforeStart?.();
    await ask("/database/move", { planHash });
  };
  const moveBack = async () => {
    // No answer while PostgreSQL comes back from a full disk
    const { confirmation } = await until("what would stay behind is known", () => true, "/database/left-behind", 2);
    await ask("/database/move-back", { confirmation });
  };
  /** Waits for the step the program reports, does `what` there, and says whether the job was still going. */
  const at = async (step: MoveStep | MoveBackStep, what: () => void): Promise<boolean> => {
    let now: any = null;
    while (now?.run?.step !== step && !ENDED.includes(now?.run?.phase)) {
      await Bun.sleep(20);
      now = await view();
    }
    what();
    return !ENDED.includes(now.run.phase);
  };
  /** An interrupted move, ended with the button the screen offers: continue where it can, cancel otherwise. */
  const settle = async (wanted: "continue" | "cancel"): Promise<string> => {
    const seen = await ended();
    if (!seen.isInterrupted) return `nothing to settle, the brain is in ${engine()}`;
    await ask("/database/inspect");
    const { canContinue, stopReason } = (await ended()).run;
    const isContinued = wanted === "continue" && canContinue;
    await ask(isContinued ? "/database/continue" : "/database/go-back");
    const last = await ended();
    check(last.run.phase !== "failed", `the button works (${last.run.error ?? "no error"})`);
    return `${isContinued ? "continued" : "cancelled"}${canContinue ? "" : ` (cannot be continued: ${stopReason})`}, the brain is in ${engine()}`;
  };
  const cutPower = () => kill(processesOf(home));
  const endDatabase = () => kill(processesOf(home, (command) => /\bpostgres\b.* -D /.test(command)));
  return { box, state, start, view, ended, engine, samePages, move, moveBack, at, settle, cutPower, endDatabase };
}

type Brain = Awaited<ReturnType<typeof brainIn>>;

async function cutMove({ check }: Helpers, brain: Brain, table: string[]): Promise<void> {
  const cut = async (what: string, step: MoveStep | MoveBackStep) => {
    const isUnderWay = await brain.at(step, brain.cutPower);
    const was = `in ${brain.engine()}`;
    await Bun.sleep(2000);
    await brain.start();
    console.log(`    cut ${what} at "${step}" (${isUnderWay ? "under way" : "already ended"}); ${was}`);
    return was;
  };
  /** With the built-in database the brain began with, as before the move. */
  const backToBegin = async () => {
    if (brain.engine() !== "postgres") return;
    await brain.moveBack();
    const { run } = await brain.ended();
    check(run.phase === "done", `the way back goes through (${run.error ?? run.phase})`);
    await brain.samePages("after the way back", "pglite");
  };

  console.log("  the power goes off during the move");
  for (const [step, wanted] of [["schema", "cancel"], ["copy", "cancel"], ["copy", "continue"], ["verify", "continue"], ["flip", "continue"]] as const) {
    await brain.move();
    const was = await cut("the move", step);
    await brain.samePages("before any button is pressed");
    const settled = await brain.settle(wanted);
    console.log(`      ${settled}`);
    await brain.samePages("after it");
    table.push(`move to PostgreSQL, power cut at "${step}" | ${was} | ${settled} | all pages`);
    await backToBegin();
  }

  console.log("  the database dies under the move");
  await brain.move();
  await brain.at("copy", brain.endDatabase);
  const { run } = await brain.ended();
  console.log(`    ${run.phase}: ${run.error}`);
  await brain.samePages("before any button is pressed");
  const settled = await brain.settle("continue");
  console.log(`      ${settled}`);
  await brain.samePages("after it");
  table.push(`move to PostgreSQL, the database dies at "copy" | ${run.phase}: ${run.error} | ${settled} | all pages`);

  if (brain.engine() !== "postgres") {
    await brain.move();
    check((await brain.ended()).run.phase === "done", "the move goes through");
  }
  await brain.samePages("after the move", "postgres");

  console.log("  the power goes off during the way back");
  // "rename" is over in milliseconds: a cut at "create" finds the folder as it leaves it
  for (const step of ["export", "create", "import", "compare"] as const) {
    await brain.moveBack();
    const was = await cut("the way back", step);
    await brain.samePages("after the next start");
    table.push(`back to the built-in database, power cut at "${step}" | ${was} | in ${brain.engine()} | all pages`);
    if (brain.engine() === "postgres") continue;
    await brain.move();
    await brain.ended();
  }
  await backToBegin();
}

async function fullDisk({ check }: Helpers, brain: Brain, disk: string, table: string[]): Promise<void> {
  const fillers = [join(disk, "filler-1.bin"), join(disk, "filler-2.bin")] as const;
  const block = Buffer.alloc(4_000_000, 7);
  const fill = (file: string, left: number) => {
    const opened = openSync(file, "w");
    try {
      while (freeBytes(disk) > left) writeSync(opened, block, 0, Math.min(block.length, freeBytes(disk) - left));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOSPC") throw error;
    }
    closeSync(opened);
    console.log(`    the disk has ${Math.round(freeBytes(disk) / 1e6)} MB left`);
  };
  const empty = () => fillers.forEach((file) => rmSync(file, { force: true }));
  const outcome = async (isUnderWay = true) => {
    const { run } = await brain.ended();
    return `${isUnderWay ? "" : "(the job had ended) "}${run.phase}${run.error ? `: ${run.error}` : ""}, in ${brain.engine()}`;
  };

  for (const step of ["schema", "copy", "flip"] as const) {
    await brain.move(() => fill(fillers[0], FREE_BYTES_BEFORE_MOVE));
    const isUnderWay = await brain.at(step, () => fill(fillers[1], FREE_BYTES_WHEN_FULL));
    const was = await outcome(isUnderWay);
    console.log(`    full at "${step}": ${was}`);
    empty();
    await brain.samePages("with room again");
    const settled = await brain.settle("continue");
    console.log(`      ${settled}`);
    await brain.samePages("after it");
    table.push(`move to PostgreSQL, disk full at "${step}" | ${was} | ${settled} | all pages`);
    if (brain.engine() !== "postgres") continue;
    await brain.moveBack();
    check((await brain.ended()).run.phase === "done", "the way back goes through");
  }
  await brain.move();
  check((await brain.ended()).run.phase === "done", "the move goes through");

  for (const step of [null, "create", "import"] as const) {
    fill(fillers[0], step ? FREE_BYTES_ALLOWED : FREE_BYTES_REFUSED);
    await brain.moveBack();
    const isUnderWay = step ? await brain.at(step, () => fill(fillers[1], FREE_BYTES_WHEN_FULL)) : true;
    const was = await outcome(isUnderWay);
    console.log(`    full ${step ? `at "${step}"` : "from the start"}: ${was}`);
    empty();
    await brain.samePages("with room again");
    table.push(`back to the built-in database, disk ${step ? `full at "${step}"` : "too full from the start"} | ${was} | - | all pages`);
    if (brain.engine() === "postgres") continue;
    await brain.move();
    check((await brain.ended()).run.phase === "done", "the move goes through again");
  }
}

const printTable = (table: string[]) => console.log(`\n    where | what was left | after | pages\n    ${table.join("\n    ")}`);

function requireMac(): void {
  if (process.platform !== "darwin") throw new Error("the move to PostgreSQL is offered on macOS only");
}

export async function cutMoves(helpers: Helpers): Promise<void> {
  requireMac();
  const table: string[] = [];
  // A plain folder name: PostgreSQL refuses one in another script than the computer's
  const home = mkdtempSync(join(tmpdir(), "gbd-e2e-move-"));
  try {
    await cutMove(helpers, await brainIn(home, helpers), table);
  } finally {
    printTable(table);
    await helpers.removeSandbox({ home, real: false, exe: helpers.exe });
  }
}

export async function fullMoves(helpers: Helpers): Promise<void> {
  requireMac();
  const table: string[] = [];
  const image = join(mkdtempSync(join(tmpdir(), "gbd-e2e-image-")), "disk.sparseimage");
  const disk = `/Volumes/${VOLUME}`;
  if (existsSync(disk)) throw new Error(`refused, ${disk} is already there`);
  const home = join(disk, "home");
  try {
    for (const command of [["hdiutil", "create", "-size", "6g", "-type", "SPARSE", "-fs", "APFS", "-volname", VOLUME, image], ["hdiutil", "attach", "-nobrowse", image]]) {
      const done = quiet(command);
      if (done.exitCode !== 0) throw new Error(`${command.join(" ")}: ${done.stderr}`);
    }
    mkdirSync(home);
    await fullDisk(helpers, await brainIn(home, helpers), disk, table);
  } finally {
    printTable(table);
    if (existsSync(disk)) {
      await helpers.removeSandbox({ home, real: false, exe: helpers.exe });
      kill(processesOf(disk));
      quiet(["hdiutil", "detach", "-force", disk]);
    }
  }
}
