// The PostgreSQL programs of the private server: making the database folder, starting, stopping and finding its processes.
// Only processes whose image is inside Dock's own program folder are ever ended.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { realSpawnRun } from "../core/download.ts";
import { LOOPBACK_HOST } from "../core/endpoints.ts";
import { spawnHidden } from "../core/hidden-process.ts";
import { allPids, programOfPid } from "./private-server-macos.ts";
import type { ServerLayout } from "./private-server-layout.ts";

export const SERVER_USER = "gbrain";
/** STATUS_DLL_NOT_FOUND: a program of the server could not load, in practice the Visual C++ runtime. */
const DLL_NOT_FOUND = 0xc0000135;
const LOG_LIMIT_BYTES = 5 * 1024 * 1024;
const START_SECONDS = 90;

/** The environment of the server programs: no PG* setting of another PostgreSQL on this PC, messages in English. */
export function serverEnv(ctx: Pick<Ctx, "env">): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(ctx.env)) if (value !== undefined && !/^PG/i.test(name)) env[name] = value;
  env.LC_MESSAGES = "C";
  return env;
}

const program = (layout: ServerLayout, name: string) => join(layout.bin, process.platform === "win32" ? `${name}.exe` : name);

async function runTool(ctx: Ctx, argv: string[], timeoutMs: number): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return realSpawnRun(argv, { env: serverEnv(ctx), timeoutMs });
}

function toolFailure(what: string, result: { exitCode: number; stderr: string; stdout: string }): DockError {
  if (result.exitCode >>> 0 === DLL_NOT_FOUND) return new DockError("internal", `${what}: a program could not load. Install the Microsoft Visual C++ runtime (x64) and try again.`);
  const said = (result.stderr || result.stdout).trim().split("\n").slice(-4).join(" ").trim();
  return new DockError("internal", `${what} (exit ${result.exitCode})${said ? `: ${said}` : ""}`);
}

const isAscii = (path: string) => [...path].every((char) => char.charCodeAt(0) < 128);

/**
 * initdb cannot read its own files through a path with non-ASCII letters. It then gets them through a temporary drive
 * letter (subst), which exists only while initdb runs.
 */
async function withAsciiShare<T>(ctx: Ctx, layout: ServerLayout, run: (share: string[]) => Promise<T>): Promise<T> {
  // Only Windows needs to be told: elsewhere initdb finds its files by itself, whatever letters the path holds
  if (process.platform !== "win32") return run([]);
  if (isAscii(layout.share)) return run(["-L", layout.share]);
  const subst = join(ctx.env.SystemRoot ?? ctx.env.SYSTEMROOT ?? "C:\\Windows", "System32", "subst.exe");
  for (const letter of "QRSTUVWXYZPONMLK") {
    const drive = `${letter}:`;
    if (existsSync(`${drive}\\`)) continue;
    // Refused when the letter is taken by something that has no root to see (an empty card reader)
    if ((await realSpawnRun([subst, drive, layout.program])).exitCode !== 0) continue;
    try {
      return await run(["-L", `${drive}/share`]);
    } finally {
      await realSpawnRun([subst, drive, "/d"]);
    }
  }
  throw new DockError("internal", "no free drive letter to prepare the database with; free one (Q: to Z:) and try again");
}

/**
 * A postmaster.pid naming a live program that is not Dock's server (the number was reused after a crash or a
 * restart) makes PostgreSQL refuse to start on macOS. Only that file goes; the rest of the folder is untouched.
 */
export async function removeStalePidFile(ctx: Ctx, layout: ServerLayout): Promise<boolean> {
  const pid = postmasterPid(layout);
  if (pid === null || (await serverProcesses(ctx, layout)).includes(pid)) return false;
  rmSync(join(layout.data, "postmaster.pid"), { force: true });
  return true;
}

/** A new database folder. Built aside and renamed at the end, so a half-made one is never taken for a database. */
export async function createCluster(ctx: Ctx, layout: ServerLayout, password: string): Promise<void> {
  const fresh = `${layout.data}.new`;
  const passwordFile = join(layout.dataRoot, "initdb.pw");
  rmSync(fresh, { recursive: true, force: true });
  writeFileSync(passwordFile, `${password}\n`, { mode: 0o600 });
  try {
    const result = await withAsciiShare(ctx, layout, (share) =>
      runTool(
        ctx,
        [program(layout, "initdb"), "-D", fresh, ...share, "-U", SERVER_USER, "--auth=scram-sha-256", `--pwfile=${passwordFile}`, "-E", "UTF8", "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--locale=C", "--data-checksums"],
        5 * 60_000,
      ),
    );
    if (result.exitCode !== 0) throw toolFailure("the database folder could not be prepared", result);
  } finally {
    rmSync(passwordFile, { force: true });
  }
  // No Unix socket on macOS: nothing uses it, and a path under Application Support can be too long for one
  const socket = process.platform === "darwin" ? "unix_socket_directories = ''\n" : "";
  appendFileSync(join(fresh, "postgresql.conf"), `\nlisten_addresses = '${LOOPBACK_HOST}'\nlc_messages = 'C'\n${socket}`);
  renameSync(fresh, layout.data);
}

/** The pid postmaster.pid names, or null when there is none. */
export function postmasterPid(layout: ServerLayout): number | null {
  try {
    // Only the first line is read: a later line holds the folder in the system code page
    const pid = Number(readFileSync(join(layout.data, "postmaster.pid"), "latin1").split("\n")[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    // No file: no server was started, or it stopped cleanly
    return null;
  }
}

/** Any version under Dock's postgres folder: a server of the version before an update is still Dock's own. */
export function isOwnServerProgram(layout: ServerLayout, path: string): boolean {
  const root = realpathSync(dirname(layout.program)) + sep;
  return path.startsWith(root) && basename(path) === "postgres";
}

/** Every running postgres whose program is Dock's own. */
export async function serverProcesses(ctx: Ctx, layout: ServerLayout): Promise<number[]> {
  if (process.platform === "darwin") {
    if (!existsSync(dirname(layout.program))) return [];
    return (await allPids()).filter((pid) => isOwnServerProgram(layout, programOfPid(pid) ?? ""));
  }
  const script =
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
    "Get-CimInstance Win32_Process -Filter \"Name='postgres.exe'\" -ErrorAction Stop | ForEach-Object { \"$($_.ProcessId)`t$($_.ExecutablePath)`t$($_.CommandLine)\" }";
  const result = await realSpawnRun(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], { env: serverEnv(ctx), timeoutMs: 60_000 });
  if (result.exitCode !== 0) throw toolFailure("the running programs could not be listed", result);
  const own = program(layout, "postgres").toLowerCase();
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.split("\t"))
    .filter(([, path, commandLine]) => (path?.trim() || startedProgram(commandLine)).toLowerCase() === own)
    .map(([pid]) => Number(pid));
}

/**
 * The program a server's helper was started from. Windows reports no image path for a helper left suspended by a
 * server that died while starting it, and that one keeps the port and the log file.
 */
function startedProgram(commandLine: string = ""): string {
  const found = /^"([^"]+)"\s+"?--forkchild=/.exec(commandLine);
  return found ? found[1]!.replaceAll("/", "\\") : "";
}

const END_WAIT_MS = 30_000;

/** Which of these processes no other of them started: the server itself, not its helpers. */
async function mainProcesses(pids: number[]): Promise<number[]> {
  if (process.platform === "win32" || pids.length < 2) return pids;
  const result = await realSpawnRun(["/bin/ps", "-o", "pid=,ppid=", "-p", pids.join(",")]);
  const parents = new Map(result.stdout.split("\n").map((line) => line.trim().split(/\s+/).map(Number) as [number, number]));
  return pids.filter((pid) => !pids.includes(parents.get(pid) ?? 0));
}

/**
 * Ends what a killed Dock left behind: a leftover process keeps the port and the log file open. The fast way, which
 * drops connected clients (SIGTERM would wait for them), and returns only once every process is gone.
 */
export async function endLeftovers(ctx: Ctx, layout: ServerLayout): Promise<number> {
  const pids = await serverProcesses(ctx, layout);
  if (!pids.length) return 0;
  const main = postmasterPid(layout);
  // pg_ctl where the folder names the server; a signal for anything it does not know
  if (main !== null && pids.includes(main)) await runTool(ctx, [program(layout, "pg_ctl"), "-D", layout.data, "-m", "fast", "-w", "-t", "30", "stop"], 45_000);
  for (const pid of await mainProcesses(await serverProcesses(ctx, layout))) {
    try {
      process.kill(pid, "SIGINT");
    } catch {
      // Gone since it was listed
    }
  }
  for (let waited = 0; (await serverProcesses(ctx, layout)).length; waited += 500) {
    if (waited >= END_WAIT_MS) throw new DockError("internal", "the database server left by an earlier run did not end; restart the computer, or end its postgres processes");
    await Bun.sleep(500);
  }
  return pids.length;
}

/** The form PostgreSQL stores a password in: what goes into a file never names the password itself. */
function scramVerifier(password: string): string {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
  const key = (name: string) => createHmac("sha256", salted).update(name).digest();
  const stored = createHash("sha256").update(key("Client Key")).digest("base64");
  return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${key("Server Key").toString("base64")}`;
}

/** postgres alone on the folder: takes the statement on its input and ends. */
async function runAlone(ctx: Ctx, layout: ServerLayout, statement: string): Promise<{ exitCode: number; output: string }> {
  const child = spawnHidden([program(layout, "postgres"), "--single", "-D", layout.data, "postgres"], {
    env: serverEnv(ctx),
    stdin: new TextEncoder().encode(statement),
    stdout: "ignore",
    stderr: "pipe",
  });
  const output = await new Response(child.stderr).text();
  return { exitCode: await child.exited, output };
}

/**
 * postgres refuses to run with an administrator's rights. pg_ctl takes them away before it starts a program, so on
 * Windows it starts a small script in the server's place, and the script runs postgres alone. The paths travel as
 * environment variables: the script itself is plain ASCII whatever the folder is called.
 */
async function runAloneThroughPgCtl(ctx: Ctx, layout: ServerLayout, statement: string): Promise<{ exitCode: number; output: string }> {
  const file = (name: string) => join(layout.dataRoot, `alone.${name}`);
  const [script, input, output, done] = [file("cmd"), file("sql"), file("out"), file("done")];
  const clear = () => [script, input, output, done].forEach((path) => rmSync(path, { force: true }));
  clear();
  writeFileSync(input, statement, { mode: 0o600 });
  writeFileSync(script, ['@echo off', '"%GD_PG%" --single -D "%GD_DATA%" postgres < "%GD_IN%" > "%GD_OUT%" 2>&1', '>"%GD_DONE%" echo %ERRORLEVEL%', ""].join("\r\n"));
  try {
    // Ends with a failure either way: the script is gone before any server is ready. What it wrote says how it went
    const child = spawnHidden([program(layout, "pg_ctl"), "-D", layout.data, "-p", script, "-w", "-t", "60", "start"], {
      env: { ...serverEnv(ctx), GD_PG: program(layout, "postgres"), GD_DATA: layout.data, GD_IN: input, GD_OUT: output, GD_DONE: done },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    const started = await child.exited;
    const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
    const code = read(done).trim();
    return { exitCode: code ? Number(code) : started || 1, output: read(output) };
  } finally {
    clear();
  }
}

/**
 * A new password for the database user, for a folder whose password is lost. The server must be stopped.
 * pg_hba.conf is not touched.
 */
export async function resetPassword(ctx: Ctx, layout: ServerLayout, password: string): Promise<void> {
  const statement = `ALTER ROLE ${SERVER_USER} PASSWORD '${scramVerifier(password)}'\n`;
  const { exitCode, output } = await (process.platform === "win32" ? runAloneThroughPgCtl : runAlone)(ctx, layout, statement);
  // Single mode exits 0 even when the statement failed
  if (exitCode !== 0 || /\b(ERROR|FATAL|PANIC):/.test(output)) throw toolFailure("a new database password could not be set", { exitCode, stdout: "", stderr: output });
}

function logTail(layout: ServerLayout, from: number): string {
  try {
    return readFileSync(layout.log).subarray(from).toString("utf8").trim().split("\n").slice(-4).join(" ").trim();
  } catch {
    // No log yet: the exit code is all there is
    return "";
  }
}

export async function startProcess(ctx: Ctx, layout: ServerLayout, port: number): Promise<void> {
  let logged = existsSync(layout.log) ? statSync(layout.log).size : 0;
  if (logged > LOG_LIMIT_BYTES) {
    truncateSync(layout.log);
    logged = 0;
  }
  // No pipes: the server inherits pg_ctl's handles and would hold them open for as long as it runs
  const child = spawnHidden([program(layout, "pg_ctl"), "-D", layout.data, "-l", layout.log, "-o", `-p ${port}`, "-w", "-t", String(START_SECONDS), "start"], {
    env: serverEnv(ctx),
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  const exitCode = await child.exited;
  if (exitCode !== 0) throw toolFailure("the database server did not start", { exitCode, stdout: "", stderr: logTail(layout, logged) });
}

export async function stopProcess(ctx: Ctx, layout: ServerLayout): Promise<void> {
  const result = await runTool(ctx, [program(layout, "pg_ctl"), "-D", layout.data, "-m", "fast", "-w", "-t", "60", "stop"], 90_000);
  if (result.exitCode !== 0) throw toolFailure("the database server did not stop", result);
}

/** The identifier initdb gave this database folder: how a connection proves it reached this server. */
export async function folderIdentifier(ctx: Ctx, layout: ServerLayout): Promise<string> {
  const result = await runTool(ctx, [program(layout, "pg_controldata"), "-D", layout.data], 60_000);
  const found = /Database system identifier:\s+(\d+)/.exec(result.stdout);
  if (!found) throw toolFailure("the database folder could not be read", result);
  return found[1]!;
}
