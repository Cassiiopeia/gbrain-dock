// The update-backup case of e2e.ts (Windows): what each kind of update backs up, and what happens when the disk is full.
// The program under test is the installed copy of a box; it updates itself to the newest published release.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Box, run as runProgram } from "./e2e.ts";

interface Helpers {
  sandbox(name: string): Box;
  removeSandbox(box: Box): Promise<void>;
  setUpAndUse(box: Box): Promise<void>;
  run: typeof runProgram;
  healthy(box: Box): Promise<void>;
  check(condition: unknown, what: string): void;
  stateDir(box: Box): string;
}

const DISK_MB = 24;

/**
 * `folder` on a small disk: a real full disk, not a made-up answer. Needs an administrator (CI runners are).
 * diskpart cannot read the Korean letters of the sandbox path, so the disk is mounted beside it and `folder` is a junction to it.
 */
function smallDisk(folder: string) {
  const place = mkdtempSync(join(tmpdir(), "gbd-small-disk-"));
  const image = join(place, "small.vhd");
  const mount = join(place, "mount");
  mkdirSync(mount);
  const diskpart = (lines: string[]) => {
    const script = `${image}.txt`;
    writeFileSync(script, lines.join("\r\n"));
    const done = Bun.spawnSync(["diskpart.exe", "/s", script], { stdout: "pipe", stderr: "pipe" });
    if (done.exitCode !== 0) throw new Error(`diskpart: ${done.stdout}${done.stderr}`);
  };
  diskpart([`create vdisk file="${image}" maximum=${DISK_MB} type=fixed`, `select vdisk file="${image}"`, "attach vdisk", "create partition primary", "format fs=ntfs quick", `assign mount="${mount}"`]);
  symlinkSync(mount, folder, "junction");
  return () => {
    unlinkSync(folder);
    try {
      diskpart([`select vdisk file="${image}"`, "detach vdisk"]);
      rmSync(place, { recursive: true, force: true });
    } catch (error) {
      // Windows may have let go of it already; the small file left in the temp folder does not matter
      console.log(`    note: ${String(error).trim().split("\n").at(-1)}`);
    }
  };
}

export async function updateBackup({ sandbox, removeSandbox, setUpAndUse, run, healthy, check, stateDir }: Helpers): Promise<void> {
  const box = sandbox("updatebackup");
  const backups = join(stateDir(box), "backups");
  const installed = join(box.home, "AppData", "Local", "gbrain-dock", "gbrain-dock.exe");
  mkdirSync(join(installed, ".."), { recursive: true });
  copyFileSync(box.exe, installed);
  box.exe = installed;

  const api = async (method: string, path: string, body?: unknown): Promise<any> => {
    const runDir = join(stateDir(box), "run");
    const { uiPort } = JSON.parse(readFileSync(join(runDir, "serve.json"), "utf8"));
    const response = await fetch(`http://127.0.0.1:${uiPort}/api/v1${path}`, {
      method,
      headers: { "x-gbrain-dock-token": readFileSync(join(runDir, "ui-token"), "utf8").trim(), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.json();
  };
  const folders = () => (existsSync(backups) ? readdirSync(backups).filter((name) => /^(gbrain|brain)-/.test(name)).sort() : []);
  const show = async (label: string) => {
    const listed = ((await api("GET", "/backup")).data?.backups ?? []).map((item: any) => `${item.name} (${item.madeBy ?? "a person"})`);
    console.log(`    ${label}\n      in the folder: ${folders().map((name) => `${name} [${readdirSync(join(backups, name)).join(", ")}]`).join("; ") || "nothing"}\n      in the Backups list: ${listed.join("; ") || "nothing"}`);
  };
  const updateGbrain = async (action = "--force") => {
    const before = (await run(box, ["gbrain-update"])).data?.lastResult?.at ?? null;
    await run(box, ["gbrain-update", action, "--apply", ...(action === "--force" ? ["--even-if-busy"] : [])]);
    for (let i = 0; i < 300; i++, await Bun.sleep(2000)) {
      const { data } = await run(box, ["gbrain-update"], { allowFail: true });
      if (data && !data.inProgress && data.lastResult && data.lastResult.at !== before) {
        const { action: done, state, from, to, error } = data.lastResult;
        console.log(`    gbrain ${done}: ${state}, ${from?.version} -> ${to?.version}${error ? `, ${error}` : ""}`);
        return data.lastResult;
      }
    }
    throw new Error("the gbrain update did not finish within 10 minutes");
  };

  try {
    await setUpAndUse(box);
    await show("before any update");

    await api("POST", "/backup/create", {});
    for (let i = 0; i < 90 && !["done", "failed"].includes((await api("GET", "/backup")).data?.run.phase); i++) await Bun.sleep(2000);
    const [personal] = folders().filter((name) => name.startsWith("brain-"));
    check(personal, `a person's backup is made (${personal})`);

    console.log("  the app alone");
    const beforeApp = folders();
    await run(box, ["update", "--apply"], { minutes: 15 });
    await healthy(box);
    console.log(`    app now: ${JSON.stringify((await run(box, ["version"])).data)}`);
    await show("after the update of the app");
    check(folders().join() === beforeApp.join(), "an update of the app makes no backup");

    console.log("  the disk is full");
    const aside = `${backups}-aside`;
    renameSync(backups, aside);
    const unmount = smallDisk(backups);
    try {
      const held = await updateGbrain();
      check(held.state === "aborted" && held.error, "the update of gbrain is held and says why");
      check(!folders().length, "no half-made backup is left");
      await healthy(box);
    } finally {
      unmount();
      renameSync(aside, backups);
    }

    // Three times: the third shows which backup goes
    for (const round of [1, 2, 3]) {
      console.log(`  gbrain, after the new app, update ${round}`);
      const result = await updateGbrain();
      check(result.state === "updated", `the update is done (${result.state})`);
      await show(`after update ${round}`);
    }
    const automatic = folders().filter((name) => name.startsWith("gbrain-"));
    check(automatic.length === 2, `two automatic backups are kept (${automatic.length})`);
    check(folders().includes(personal), "the person's backup is still there");

    console.log("  the backup opens");
    const back = await updateGbrain("--rollback");
    check(back.state === "rollback_done", "the brain is put back from the newest automatic backup");
    await healthy(box);
    await show("after going back");
  } finally {
    await removeSandbox(box);
  }
}
