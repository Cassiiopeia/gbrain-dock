// The cut-changes case of e2e.ts (Windows): the power going off in the middle of a change of the search model, of the copy of
// another brain on this computer, and of an update of the program itself. As in e2e-cuts.ts, a cut ends every process at once at
// a point seen on the disk; then the program is started the way a person does it and the pages are read back.

import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { countFiles, cutPower, onRealMachine, type Helpers, type RealMachine } from "./e2e-cuts.ts";
import { embedding } from "./e2e-model.ts";

const json = (path: string): any => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // Not there, or being written right now
    return null;
  }
};

export async function cutChanges(helpers: Helpers): Promise<void> {
  await onRealMachine(helpers, async (at) => {
    const table: string[] = [];
    await cutModelChange(helpers, at, table);
    await cutProgramUpdate(helpers, at, table);
    await cutBrainCopy(helpers, at, table);
    console.log(`\n    where | what the cut left | the next start | pages\n    ${table.join("\n    ")}`);
  });
}

/** Ends everything at the moment `point` is true. */
async function cutAt({ check }: Helpers, { state }: RealMachine, label: string, point: () => boolean): Promise<void> {
  const { pid } = json(join(state, "run", "serve.json"));
  const deadline = Date.now() + 240_000;
  while (!point() && Date.now() < deadline) await Bun.sleep(1);
  const isSeen = point();
  cutPower({ kill: () => void Bun.spawnSync(["taskkill.exe", "/F", "/PID", String(pid)], { stdout: "ignore", stderr: "ignore" }) });
  check(isSeen, `cut ${label}`);
  await Bun.sleep(2000);
}

async function cutModelChange(helpers: Helpers, at: RealMachine, table: string[]): Promise<void> {
  const { check } = helpers;
  const { brainHome, state, api } = at;
  console.log("  a change of the search model is cut off");
  const snapshots = () => readdirSync(brainHome).filter((name) => name.startsWith(".dock-embedding-"));
  const isMarked = () => snapshots().some((name) => existsSync(join(brainHome, name, "previous.json")));
  const models = () => `${json(join(state, "config.json"))?.ollama?.embeddingModel ?? "embeddinggemma"} in the settings, ${json(join(brainHome, "config.json"))?.embedding_model} in the brain`;
  const before = models();
  console.log(`    ${before}`);
  const change = () => api("POST", "/setup/embedding", { source: "local-ollama", modelId: "bge-m3" });
  const progress = async () => (await api("GET", "/setup/embedding")).data?.change;

  embedding.delay = 400;
  const points: [string, () => boolean][] = [
    ["as the copy of the database begins", () => snapshots().length > 0],
    ["as the change begins", isMarked],
    ["as the brain takes the new model", () => isMarked() && String(json(join(brainHome, "config.json"))?.embedding_model).includes("bge-m3")],
  ];
  for (const [label, point] of points) {
    const asked = await change();
    check(asked.ok !== false, `the change is asked for (${asked.status ?? asked.error?.message})`);
    await cutAt(helpers, at, label, point);
    const was = `${models()}; ${snapshots().length} snapshot, ${isMarked() ? "whole" : "not whole"}`;
    await at.start();
    console.log(`      ${was}\n      after the next start: ${models()}; ${snapshots().length} snapshot`);
    check(models() === before && !isMarked(), "the model from before is back, in the settings and in the brain");
    await at.samePages(`model change cut ${label}`);
    table.push(`search model, ${label} | ${was} | the model from before is back | all pages`);
  }

  embedding.delay = 0;
  await change();
  for (let i = 0; i < 300 && !["done", "failed"].includes((await progress())?.phase); i++) await Bun.sleep(1000);
  const last = await progress();
  console.log(`    not cut: ${last.phase}, ${last.message ?? last.error}; ${models()}`);
  check(last.phase === "done", "the same change then goes through");
  await at.samePages("after the change");
}

async function cutProgramUpdate(helpers: Helpers, at: RealMachine, table: string[]): Promise<void> {
  const { check, run, stop, exe } = helpers;
  const { box, programDir, state } = at;
  console.log("  an update of the program is cut off");
  const installed = join(programDir, "gbrain-dock.exe");
  const sizeOf = (name: string) => (existsSync(join(programDir, name)) ? statSync(join(programDir, name)).size : 0);
  const files = () => readdirSync(programDir).filter((name) => /^gbrain-dock.*\.exe$/.test(name)).sort().join(", ");
  const version = async () => (await run({ ...box, exe: installed }, ["version"])).data?.version;
  const job = join(state, "run", "update-job.json");
  const whole = sizeOf("gbrain-dock.exe");
  const own = await version();

  const points: [string, () => boolean][] = [
    ["half way through the download", () => sizeOf("gbrain-dock.new.exe") > whole / 3],
    ["as the new file takes its place", () => sizeOf("gbrain-dock.old.exe") > 0],
    ["as the program stops for the new one", () => existsSync(job)],
  ];
  for (const [label, point] of points) {
    // Started again from the version before, as on the day the update came
    if ((await version()) !== own) {
      await stop(box);
      await Bun.sleep(3000);
      copyFileSync(exe, installed);
    }
    for (const name of ["gbrain-dock.old.exe", "gbrain-dock.new.exe"]) rmSync(join(programDir, name), { force: true });
    await run({ ...box, exe: installed }, []);
    await helpers.healthy(box);
    // Not waited for: the command only comes back once the new version answers
    const asked = run({ ...box, exe: installed }, ["update", "--apply"], { allowFail: true });
    await cutAt(helpers, at, label, point);
    await asked;
    const was = files();
    check(existsSync(installed), "there is a program to start");
    const now = await version();
    await run({ ...box, exe: installed }, []);
    await helpers.healthy(box);
    console.log(`      ${was}\n      after the next start: version ${now}; ${files()}`);
    await at.samePages(`program update cut ${label}`);
    const later = await version();
    table.push(`program update, ${label} | ${was} | version ${now} starts, later ${later} | all pages`);
  }
  await run({ ...box, exe: installed }, ["update", "--apply"], { allowFail: true });
  for (let i = 0; i < 120 && ((await version()) === own || existsSync(job)); i++) await Bun.sleep(1000);
  await helpers.healthy(box);
  console.log(`    not cut: version ${await version()}`);
  check((await version()) !== own, "the same update then goes through");
  await at.samePages("after the update");

  // The rest is about this build again
  await stop(box);
  await Bun.sleep(3000);
  copyFileSync(exe, installed);
  await at.start();
}

async function cutBrainCopy(helpers: Helpers, at: RealMachine, table: string[]): Promise<void> {
  const { check, stop } = helpers;
  const { box, home, brainHome, state, api } = at;
  console.log("  the copy of another brain is cut off");
  // The person's own gbrain: the same pages in a folder an AI tool is connected to
  const oldHome = join(home, "my old brain");
  const source = join(oldHome, ".gbrain");
  await stop(box);
  await Bun.sleep(4000);
  mkdirSync(oldHome);
  // The sockets of gbrain stay behind on Windows after it stopped, and they cannot be read as files
  cpSync(brainHome, source, { recursive: true, filter: (path) => !path.endsWith(".sock") });
  const config = json(join(source, "config.json"));
  writeFileSync(join(source, "config.json"), JSON.stringify({ ...config, database_path: join(source, "brain.pglite") }, null, 2));
  const settings = join(home, ".claude.json");
  writeFileSync(settings, JSON.stringify({ ...json(settings), mcpServers: { "my-gbrain": { command: "gbrain", args: ["serve"], env: { GBRAIN_HOME: oldHome } } } }, null, 2));
  const print = () => readdirSync(source, { recursive: true }).map(String).filter((name) => !name.endsWith(".sock")).sort().map((name) => `${name} ${statSync(join(source, name)).size} ${statSync(join(source, name)).mtimeMs}`).join("\n");
  await at.start();
  const untouched = print();

  const target = join(state, "brain-home", ".gbrain");
  const isPending = () => existsSync(join(state, "brain-import", "brain-import-pending.json"));
  const inUse = () => (json(join(state, "config.json"))?.paths?.gbrainHome ? "the copy" : "the brain from before");
  const left = () => `${countFiles(`${target}.copying`)} files half copied, ${countFiles(target)} in place${isPending() ? ", marked as not finished" : ""}; in use: ${inUse()}`;
  const total = countFiles(source);
  const ask = async () => {
    const asked = await api("POST", "/brain-import/apply", { source });
    check(asked.ok !== false, `the copy is asked for (${asked.status ?? asked.error?.message})`);
  };
  const points: [string, () => boolean][] = [
    ["as it begins", () => countFiles(`${target}.copying`) > 0],
    ["half way", () => countFiles(`${target}.copying`) > total / 2],
    ["as it takes its place", isPending],
    ["as the program goes over to it", () => inUse() === "the copy"],
  ];
  for (const [label, point] of points) {
    await ask();
    await cutAt(helpers, at, `the copy ${label}`, point);
    const was = left();
    await at.start();
    console.log(`      ${was}\n      after the next start: ${left()}`);
    check(!isPending(), "nothing is left half done");
    check(print() === untouched, "the person's own brain is as it was");
    await at.samePages(`copy cut ${label}`);
    table.push(`copy of a brain, ${label} | ${was} | in use: ${inUse()}${countFiles(target) ? "" : ", can be asked for again"} | all pages`);
  }
  if (inUse() !== "the copy") {
    await ask();
    let run: any = null;
    for (let i = 0; i < 180 && !["done", "failed", "stopped"].includes(run?.phase); i++, await Bun.sleep(1000)) run = (await api("GET", "/brain-import/progress")).data;
    console.log(`    not cut: ${run?.phase} ${run?.error?.message ?? ""}`);
    check(run?.phase === "done", "the same copy then goes through");
    await at.samePages("after the copy");
  }
  rmSync(oldHome, { recursive: true, force: true });
}
