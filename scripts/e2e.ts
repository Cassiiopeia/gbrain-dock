// Clean-install test of the built program: install from nothing, set up, use, remove everything, install again, plus edge cases.
//
//   bun scripts/e2e.ts --exe dist/gbrain-dock.exe            every case in temporary --home folders (safe on a developer PC)
//   bun scripts/e2e.ts --exe dist/gbrain-dock.exe --real     also the real install and uninstall (Windows)
//   --published <exe> --previous <exe> --shots <folder>      the removal case: the released exe, the one before it, where screenshots go
//   --only brain-repair --published <0.43.3 program>         the repair of a brain that 0.43.3 imported (Windows, macOS)
//   --only <name,name>                                       run some cases
//   --only network-folder                                    documents chosen by a network path (Windows)
//
// The language model is a stand-in served by this script, so no model is downloaded. gbrain itself is installed for real.
// --real writes to the user profile and the registry. It runs only with GBRAIN_DOCK_E2E_REAL=1 and refuses when an install,
// settings or a brain are already there: it only ever deletes what it made itself (CI runners are empty every time).

import { brainRepair } from "./e2e-brain-repair.ts";
import { removal } from "./e2e-removal.ts";
import { teamBrain } from "./e2e-team.ts";
import { networkFolder } from "./e2e-network-folder.ts";
import { updateBackup } from "./e2e-update-backup.ts";
import { waitingSaves } from "./e2e-waiting-saves.ts";
import { boxLogs, keepLogs } from "./e2e-logs.ts";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const value = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const exe = resolve(value("--exe") ?? "dist/gbrain-dock.exe");
const only = value("--only")?.split(",");

// Stand-in model server (the Ollama endpoints gbrain-dock and gbrain use).
let isChatDown = false;
function vector(text: string, size: number): number[] {
  const seed = new Bun.CryptoHasher("sha256").update(text).digest();
  const raw = Array.from({ length: size }, (_, i) => (seed[i % 32] - 127) / 128 + Math.sin(i) / 50);
  const norm = Math.hypot(...raw);
  return raw.map((x) => x / norm);
}
const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const names = ["embeddinggemma:latest", "fake-llm:latest"];
    if (path === "/api/tags") return Response.json({ models: names.map((name) => ({ name, model: name })) });
    if (path === "/api/version") return Response.json({ version: "0.0-fake" });
    if (path === "/v1/models") return Response.json({ object: "list", data: names.map((id) => ({ id })) });
    if (request.method !== "POST") return Response.json({ ok: true });
    const body = (await request.json().catch(() => ({}))) as { model?: string; input?: string | string[]; prompt?: string; dimensions?: number; stream?: boolean };
    if (path.includes("embed")) {
      const input = body.input ?? body.prompt ?? "";
      const vectors = (Array.isArray(input) ? input : [input]).map((text) => vector(String(text), body.dimensions ?? 768));
      if (path.startsWith("/api/")) return Response.json({ model: body.model, embeddings: vectors });
      return Response.json({ object: "list", model: body.model, usage: { prompt_tokens: 1, total_tokens: 1 }, data: vectors.map((embedding, index) => ({ object: "embedding", index, embedding })) });
    }
    if (path.includes("chat")) {
      if (isChatDown) return Response.json({ error: "model is down" }, { status: 500 });
      const message = { role: "assistant", content: "## Summary\nStand-in summary.\n\n## Done\n- checked\n\n## Decisions\n- none\n\n## Next\n- none\n" };
      return Response.json({ id: "x", object: "chat.completion", created: 0, model: body.model, message, choices: [{ index: 0, message, finish_reason: "stop" }] });
    }
    return Response.json({ error: "unknown" }, { status: 404 });
  },
});

// Running the program.
type Reply = { ok?: boolean; code?: string; data?: any; summary?: string; next?: string; error?: { message?: string } };
export interface Box {
  home: string;
  real: boolean;
  exe: string;
}

export async function run(box: Box, args: string[], { allowFail = false, minutes = 8 } = {}): Promise<Reply & { exit: number; text: string }> {
  const command = [box.exe, ...args, ...(box.real ? [] : ["--home", box.home])];
  const child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GBRAIN_DOCK_HEADLESS: "1" } });
  const timer = setTimeout(() => child.kill(), minutes * 60_000);
  const [out, err, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  let reply: Reply = {};
  try {
    reply = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  } catch {
    // Not JSON: the text itself is the evidence.
  }
  const text = `${out}\n${err}`.trim();
  if (!allowFail && exit !== 0) throw new Error(`${args.join(" ")} exited ${exit}: ${text.slice(-1500)}`);
  return { ...reply, exit, text };
}

function check(condition: unknown, what: string): void {
  if (!condition) throw new Error(`check failed: ${what}`);
  console.log(`    ok  ${what}`);
}

const freePort = () => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = probe;
  probe.stop(true);
  return port!;
};

const stateDir = (box: Box) => join(box.home, ".gbrain-dock");
const logTail = (box: Box) => {
  const log = join(stateDir(box), "logs", "gbrain-dock.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(-30).join("\n") : "(no log)";
};
const docsDir = (box: Box) => join(box.home, "e2e-docs 문서");

/** Settings the way an agent makes them: through `config --set`, never by editing the file. */
async function setPorts(box: Box): Promise<void> {
  for (const key of ["port", "uiPort"]) await run(box, ["config", "--set", `${key}=${freePort()}`, "--apply"]);
}

async function configure(box: Box, { ports = true } = {}): Promise<void> {
  // The real install keeps the default ports: its program is already running when the settings are made.
  if (ports && !box.real) await setPorts(box);
  mkdirSync(docsDir(box), { recursive: true });
  writeFileSync(join(docsDir(box), "guide.md"), "# 배포 절차\n\n배포 전에 체크리스트를 확인한다.\n");
  const settings: [string, unknown][] = [
    ["ai.provider", "ollama"],
    ["ai.model", "fake-llm"],
    ["ollama.url", `http://127.0.0.1:${model.port}`],
    ["ollama.manage", false],
    ["update.check", false],
    ["gbrain.autoUpdate", false],
    ["docsFolders", [{ path: docsDir(box), source: "common", extensions: [".md"] }]],
  ];
  for (const [key, setting] of settings) await run(box, ["config", "--set", `${key}=${typeof setting === "string" ? setting : JSON.stringify(setting)}`, "--apply"]);
}

/** Starts a whole maintenance run and waits for its result. */
async function maintain(box: Box): Promise<any> {
  // The program summarizes on its own shortly after it starts, and a start is refused while that pass runs: waited out here.
  for (let i = 0; ; i++) {
    const started = await run(box, ["maintenance", "--apply"], { allowFail: true });
    if (started.exit === 0) break;
    if (started.code !== "already_running" || i >= 180) throw new Error(`maintenance --apply exited ${started.exit}: ${started.text.slice(-1500)}`);
    await Bun.sleep(2000);
  }
  for (let i = 0; i < 180; i++) {
    const status = await run(box, ["maintenance"]);
    if (status.data && !status.data.running && status.data.last) return status.data.last;
    await Bun.sleep(2000);
  }
  throw new Error("the maintenance run did not finish within 6 minutes");
}

/** The gbrain server comes up a while after the program starts, so the check is repeated for two minutes. */
async function healthy(box: Box): Promise<void> {
  let checks: any[] = [];
  let failed: any[] = [];
  for (const deadline = Date.now() + 120_000; ; await Bun.sleep(3000)) {
    const doctor = await run(box, ["doctor"], { allowFail: true });
    checks = doctor.data?.checks ?? [];
    failed = checks.filter((item: any) => !item.ok);
    if ((checks.length && !failed.length) || Date.now() > deadline) break;
  }
  check(checks.length && !failed.length, `doctor passes (${failed.map((item: any) => `${item.id}: ${item.detail}`).join("; ") || "all"})`);
}

async function stop(box: Box): Promise<void> {
  if (existsSync(box.exe)) await run(box, ["serve", "--stop", "--apply"], { allowFail: true });
}

/** Installs gbrain and creates the brain; a step left undone is a failure, not a quiet "partial". */
async function install(box: Box): Promise<void> {
  const setup = await run(box, ["setup", "--install", "--apply"], { minutes: 15 });
  const left = (setup.data?.steps ?? []).filter((step: any) => step.outcome === "failed" || step.outcome === "manual");
  check(!left.length, `setup completes (${left.map((step: any) => `${step.id}: ${step.error ?? step.detail}`).join("; ") || "all steps"})`);
}

/** Set up from nothing and use it once. */
async function setUpAndUse(box: Box): Promise<void> {
  await configure(box);
  await install(box);
  await run(box, []); // what a double-click does: starts the background program
  await healthy(box);
  const last = await maintain(box);
  check(last.steps.some((step: any) => step.name === "import" && step.result === "ok"), "documents are imported");
  check(last.steps.some((step: any) => step.name === "embed" && step.result === "ok"), "the search index is built");
  check(!last.issues.length, `the run has no problems (${last.issues.join("; ")})`);
}

function sandbox(name: string): Box {
  const home = mkdtempSync(join(tmpdir(), `gbd e2e ${name} 홈-`));
  return { home, real: false, exe };
}

async function removeSandbox(box: Box): Promise<void> {
  await stop(box);
  await keepLogs(box.home, stateDir(box));
  // gbrain may still be closing its database files right after the stop.
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(box.home, { recursive: true, force: true });
      return;
    } catch {
      await Bun.sleep(1000);
    }
  }
  console.log(`    note: could not delete ${box.home}`);
}

// Cases.
const cases: Record<string, () => Promise<void>> = {
  /** A clean home whose path has spaces and Korean letters, then wiped completely and done again. */
  async "fresh-twice"() {
    for (const round of [1, 2]) {
      console.log(`  round ${round}`);
      const box = sandbox("fresh");
      try {
        check(!existsSync(stateDir(box)) && !existsSync(join(box.home, ".gbrain")), "starts with no settings and no brain");
        await setUpAndUse(box);
      } finally {
        await removeSandbox(box);
      }
      check(!existsSync(box.home), "everything is gone after the wipe");
    }
  },

  async "broken-config"() {
    const box = sandbox("broken");
    try {
      mkdirSync(stateDir(box), { recursive: true });
      writeFileSync(join(stateDir(box), "config.json"), "{ this is not json");
      const doctor = await run(box, ["doctor"], { allowFail: true });
      const item = doctor.data?.checks?.find((entry: any) => entry.id === "config");
      check(item && !item.ok && item.fix, "a broken settings file is reported with what to do, without crashing");
    } finally {
      await removeSandbox(box);
    }
  },

  async "port-taken"() {
    const box = sandbox("port");
    let blocker: ReturnType<typeof Bun.serve> | null = null;
    try {
      await configure(box);
      await install(box);
      const wanted = JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8")).uiPort;
      blocker = Bun.serve({ port: wanted, hostname: "127.0.0.1", fetch: () => new Response("someone else") });
      const started = await run(box, []);
      const now = JSON.parse(readFileSync(join(stateDir(box), "config.json"), "utf8")).uiPort;
      check(now !== wanted && started.exit === 0, `the screen moves to a free port (${wanted} -> ${now})`);
    } finally {
      blocker?.stop(true);
      await removeSandbox(box);
    }
  },

  async "brain-deleted"() {
    const box = sandbox("nobrain");
    try {
      await setUpAndUse(box);
      await stop(box);
      await Bun.sleep(3000);
      rmSync(join(box.home, ".gbrain"), { recursive: true, force: true });
      await install(box);
      await run(box, []);
      await healthy(box);
    } finally {
      await removeSandbox(box);
    }
  },

  /** The order of a real first run: the program is started (double-click) before anything is set up. */
  async "started-before-setup"() {
    const box = sandbox("startfirst");
    try {
      // The ports are chosen before the start (changing them needs a restart); everything else is set while it runs.
      await setPorts(box);
      await run(box, []);
      await configure(box, { ports: false });
      await install(box);
      await healthy(box);
      const last = await maintain(box);
      check(!last.issues.length, `settings saved while running reach gbrain (${last.issues.join("; ")})`);
    } finally {
      await removeSandbox(box);
    }
  },

  "team-brain": () => teamBrain({ sandbox, removeSandbox, configure, install, run, healthy, maintain, check, stateDir }),

  "waiting-saves": () => waitingSaves({ sandbox, removeSandbox, configure, install, run, healthy, check, stateDir }),

  async "model-down"() {
    const box = sandbox("modeldown");
    try {
      await configure(box);
      await install(box);
      await run(box, []);
      isChatDown = true;
      const last = await maintain(box);
      check(last.steps.some((step: any) => step.name === "import" && step.result === "ok"), "documents are still imported without the chat model");
    } finally {
      isChatDown = false;
      await removeSandbox(box);
    }
  },
};

// The real install.
async function realInstall(): Promise<void> {
  if (process.platform !== "win32") throw new Error("--real is for Windows");
  if (process.env.GBRAIN_DOCK_E2E_REAL !== "1") throw new Error("--real changes this user profile: set GBRAIN_DOCK_E2E_REAL=1 on a throwaway machine");
  const home = homedir();
  const installDir = join(process.env.LOCALAPPDATA!, "gbrain-dock");
  const installed = join(installDir, "gbrain-dock.exe");
  const data = [join(home, ".gbrain-dock"), join(home, ".gbrain")];
  const found = [installDir, ...data].filter(existsSync);
  if (found.length) throw new Error(`--real refused, this machine already has: ${found.join(", ")}`);

  const registry = (key: string, name?: string) => Bun.spawnSync(["reg.exe", "query", key, ...(name ? ["/v", name] : [])], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
  const APPS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\gbrain-dock";
  const shortcut = join(process.env.APPDATA!, "Microsoft", "Windows", "Start Menu", "Programs", "GBrain-Dock.lnk");
  // The download folder a user would double-click the exe in.
  const downloads = mkdtempSync(join(tmpdir(), "gbd e2e download-"));
  const downloaded: Box = { home, real: true, exe: join(downloads, "gbrain-dock.exe") };
  const box: Box = { home, real: true, exe: installed };
  copyFileSync(exe, downloaded.exe);

  const launch = async () => {
    await run(downloaded, []);
    check(existsSync(installed), "the program copied itself to the install folder");
    check(registry(RUN_KEY, "gbrain-dock"), "it starts at sign-in");
    check(registry(APPS_KEY), "it is listed in Apps & features");
    // The background program writes the shortcut through PowerShell a moment after it starts.
    for (let i = 0; i < 60 && !existsSync(shortcut); i++) await Bun.sleep(1000);
    if (!existsSync(shortcut)) console.log(logTail(box));
    check(existsSync(shortcut), "it has a Start menu entry");
  };
  const uninstall = async (extra: string[]) => {
    await run(downloaded, ["uninstall", "--apply", ...extra]);
    // The files are deleted by a helper after the process ends.
    for (let i = 0; i < 60 && existsSync(installed); i++) await Bun.sleep(1000);
    check(!existsSync(installed), "the program files are removed");
    check(!registry(RUN_KEY, "gbrain-dock"), "the sign-in start is removed");
    check(!registry(APPS_KEY), "the Apps & features entry is removed");
    check(!existsSync(shortcut), "the Start menu entry is removed");
  };

  try {
    console.log("  first install");
    await launch();
    await configure(box);
    await install(box);
    await healthy(box);
    const last = await maintain(box);
    check(!last.issues.length, `the run has no problems (${last.issues.join("; ")})`);

    console.log("  remove the program, keep the data, install again");
    await uninstall([]);
    check(data.every(existsSync), "settings and brain are kept");
    await launch();
    await healthy(box);

    console.log("  remove everything, install again from nothing");
    await uninstall(["--remove-data", "--remove-brain", "--remove-backups"]);
    check(!data.some(existsSync), "settings and brain are gone");
    await launch();
    check(!existsSync(join(data[1], "brain.pglite")), "the new install has no old brain");
    await uninstall(["--remove-data", "--remove-brain", "--remove-backups"]);
    // The reinstall did not initialize a new brain. Report any runtime metadata without removing it.
    if (existsSync(data[1])) console.log("after reinstall: .gbrain entries", readdirSync(data[1]));
    check(!existsSync(join(data[1], "brain.pglite")), "no database remains after the second removal");
  } finally {
    await stop(box);
    rmSync(downloads, { recursive: true, force: true });
  }
}
// Windows only, and run beside the others (.github/workflows/e2e.yml)
if (only?.includes("network-folder")) cases["network-folder"] = () => networkFolder({ sandbox, removeSandbox, configure, install, run, healthy, maintain, stop, check, stateDir, docsDir });

if (flag("--real")) {
  cases.real = realInstall;
  cases.removal = () => removal({ run, check, exe, published: value("--published") && resolve(value("--published")!), previous: value("--previous") && resolve(value("--previous")!), shotsDir: resolve(value("--shots") ?? "shots") });
}

// Needs the published 0.43.3 program, so it runs only when it is asked for (.github/workflows/e2e-brain-repair.yml)
if (only?.includes("brain-repair")) cases["brain-repair"] = () => brainRepair({ sandbox, removeSandbox, configure, install, run, stop, check, stateDir, published: resolve(value("--published")!) });
// Updates itself from the real release feed, so it runs only when it is asked for (.github/workflows/e2e-update-backup.yml)
if (only?.includes("update-backup")) cases["update-backup"] = () => updateBackup({ sandbox, removeSandbox, setUpAndUse, run, healthy, check, stateDir });

let failures = 0;
if (!existsSync(exe)) throw new Error(`${exe} does not exist: run bun run build first`);
for (const [name, body] of Object.entries(cases)) {
  if (only && !only.includes(name)) continue;
  console.log(`\n=== ${name}`);
  const began = Date.now();
  boxLogs.length = 0;
  try {
    await body();
    console.log(`PASS ${name} (${Math.round((Date.now() - began) / 1000)}s)`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`);
    for (const log of boxLogs) console.log(log);
  }
}
model.stop(true);
process.exit(failures ? 1 : 0);
