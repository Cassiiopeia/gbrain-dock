// AI tool connection check in a throwaway home: connect, connect twice, the tool sees the gbrain MCP server, disconnect.
// Never touches the real profiles: every path lives under --home, every tool is started with HOME pointed there.
// Usage: bun scripts/e2e-tools.ts [--home <empty dir>] [--port 3941] [--brain]   (--brain installs and serves a real test brain)

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? fallback) : fallback);
const home = flag("--home", mkdtempSync(join(tmpdir(), "e2e-tools-")));
const port = flag("--port", "3941");
const withBrain = args.includes("--brain");
const SEEDED_FOLDERS = [".claude", ".codex", join(".omp", "agent"), join(".pi", "agent")];
const TOOL_FOLDERS = [".claude", ".claude.json", ".codex", ".omp", ".pi"];

const toolEnv = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: "" } as Record<string, string>;
delete toolEnv.CLAUDE_CONFIG_DIR;

async function run(argv: string[], opts: { input?: string; timeoutMs?: number } = {}): Promise<{ code: number; out: string }> {
  const childProcess = Bun.spawn(argv, { env: toolEnv, stdin: opts.input ? new TextEncoder().encode(opts.input) : "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => childProcess.kill(), opts.timeoutMs ?? 120_000);
  const [out, err] = await Promise.all([new Response(childProcess.stdout).text(), new Response(childProcess.stderr).text()]);
  clearTimeout(timer);
  return { code: await childProcess.exited, out: out + err };
}
const dock = (...rest: string[]) => run([process.execPath, "src/cli.ts", "--home", home, "--port", port, ...rest]);

/** Checksums of every file in the tools' own folders (gbrain-dock's state and backups excluded). */
function checksums(): Record<string, string> {
  const checksumByFile: Record<string, string> = {};
  const walk = (path: string) => {
    if (!existsSync(path)) return;
    if (statSync(path).isDirectory()) return readdirSync(path).forEach((name) => walk(join(path, name)));
    checksumByFile[relative(home, path)] = createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 12);
  };
  TOOL_FOLDERS.forEach((entry) => walk(join(home, entry)));
  return checksumByFile;
}

const rows: { tool: string; step: string; isOk: boolean | null; detail: string }[] = [];
const record = (tool: string, step: string, isOk: boolean | null, detail = "") => rows.push({ tool, step, isOk, detail });

// Seed: a user's own MCP entry, theme and a commented Codex file that must survive
SEEDED_FOLDERS.forEach((folder) => mkdirSync(join(home, folder), { recursive: true }));
writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { mine: { command: "x" } } }, null, 2));
writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ theme: "dark" }, null, 2));
// pi writes its own empty login file the first time it runs (gbrain-dock probes it), so it counts as already there
writeFileSync(join(home, ".pi", "agent", "auth.json"), "{}");
writeFileSync(join(home, ".codex", "config.toml"), '# my comment\nmodel = "x"\n');
const before = checksums();

if (withBrain) {
  const installed = await dock("setup", "--install", "--apply");
  record("gbrain", "install and init (no model, no key)", installed.code === 0, `exit ${installed.code}`);
  Bun.spawn([process.execPath, "src/cli.ts", "--home", home, "--port", port, "serve"], { env: toolEnv, stdout: "ignore", stderr: "ignore" }).unref();
  await Bun.sleep(25_000);
} else await dock("secret", "set", "mcp-token", "--stdin", "--apply"); // placeholder token: connection files only

const connectOnce = async () => (await dock("harness", "apply", "--apply")).out;
await connectOnce();
const connected = checksums();
await connectOnce();
const twice = checksums();
record("all", "connect twice = no duplicate", JSON.stringify(connected) === JSON.stringify(twice));

const status = JSON.parse((await dock("harness", "status")).out).data.harnesses as { id: string; detected: boolean; targets: { connection: string }[] }[];
for (const entry of status.filter((item) => ["omp", "pi", "claude-code", "codex"].includes(item.id))) record(entry.id, "found and connected", entry.targets.some((target) => target.connection === "gbrain-dock"), entry.detected ? "found" : "not installed");

if (withBrain) {
  const probes: [string, string[], RegExp][] = [
    ["claude-code", ["claude", "mcp", "list"], /gbrain: .*Connected/],
    ["codex", ["codex", "mcp", "list"], /gbrain\s+http.*enabled/],
  ];
  for (const [tool, argv, expected] of probes) {
    const probe = await run(argv, { timeoutMs: 90_000 }).catch(() => ({ code: 127, out: "not installed" }));
    record(tool, "the tool sees the gbrain MCP server", probe.code === 127 ? null : expected.test(probe.out), probe.code === 127 ? "not installed" : probe.out.split("\n").filter((line) => /gbrain/.test(line)).join(" | "));
  }
}

await dock("harness", "remove", "--apply");
const after = checksums();
const changed = Object.keys({ ...before, ...after }).filter((file) => before[file] !== after[file]);
// gbrain's own hook setup (run by gbrain, undone by gbrain) and the tools' own first-run writes are reported apart
const GBRAIN_OWNED = [/^\.claude[\\/]settings\.json/, /^\.claude[\\/]backups/, /^\.codex[\\/]hooks\.json/, /^\.claude\.json$/];
const ours = changed.filter((file) => !GBRAIN_OWNED.some((pattern) => pattern.test(file)));
record("all", "disconnect = our files exactly as before", ours.length === 0, ours.join(", "));
const userEntry = (() => {
  try { return JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")).mcpServers?.mine?.command === "x" && !JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")).mcpServers?.gbrain; } catch { return false; }
})();
record("claude-code", "the user's own MCP entry stays, gbrain's is gone", userEntry);
record("gbrain hooks", "left by gbrain's own undo or the tool's own writes (info)", null, changed.filter((file) => !ours.includes(file)).join(", "));
if (withBrain) await dock("serve", "--stop");

console.log(JSON.stringify({ home, rows }, null, 2));
process.exit(rows.some((row) => row.isOk === false) ? 1 : 0);
