// Installing a gbrain ref with `bun add -g` and running gbrain's own migrations afterwards.

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DockError } from "./contract.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import type { GbrainRunner } from "./gbrain.ts";
import { readVersionFile, type GbrainPackageLocation } from "./gbrain-build.ts";
import { execWithTlsFallback } from "./tls.ts";

export type ExecFn = (argv: string[], opts: { env: Record<string, string>; timeoutMs: number }) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

/** `--backend=copyfile`: gbrain's own upgrade installs this way (hardlinked global packages break plugin loaders). */
export const BUN_ADD_ARGS = ["add", "-g", "--backend=copyfile"];
export const MIGRATE_ARGS = ["apply-migrations", "--yes", "--non-interactive", "--no-autopilot-install"];

/** Text of the last few output lines, for an error message. */
export function outputTail(run: { stdout: string; stderr: string }, lines = 4): string {
  return (run.stderr.trim() || run.stdout.trim()).split(/\r?\n/).slice(-lines).join(" | ");
}

/**
 * `bun add -g --backend=copyfile github:<repo>#<ref>` into the location's BUN_INSTALL. The global folder was moved into
 * the backup, so a fresh one is created; dependencies other than gbrain that the old global package.json listed are
 * written back first so bun installs them again.
 */
export async function installGbrainRef(
  location: GbrainPackageLocation,
  spec: string,
  opts: { bun: string; env: Record<string, string>; exec: ExecFn; otherDependencies?: Record<string, string>; timeoutMs?: number },
): Promise<string> {
  mkdirSync(location.globalDir, { recursive: true });
  if (opts.otherDependencies && Object.keys(opts.otherDependencies).length) {
    writeJsonAtomic(join(location.globalDir, "package.json"), { dependencies: opts.otherDependencies });
  }
  const env = { ...opts.env, BUN_INSTALL: location.bunInstall, GBRAIN_UPGRADE_OWNS_MIGRATIONS: "1", GBRAIN_NO_AUTOPILOT_INSTALL: "1" };
  const { run } = await execWithTlsFallback(opts.exec, [opts.bun, ...BUN_ADD_ARGS, spec], { env, timeoutMs: opts.timeoutMs ?? 20 * 60_000 }, `bun add -g ${spec}`);
  if (run.exitCode !== 0) throw new DockError("gbrain_install_failed", `bun add -g ${spec} exited ${run.exitCode}: ${outputTail(run)}`);
  if (!existsSync(join(location.packageDir, "src", "cli.ts"))) throw new DockError("gbrain_install_failed", `bun add -g ${spec} finished but ${join(location.packageDir, "src", "cli.ts")} is missing`);
  const version = readVersionFile(location.packageDir);
  if (!version) throw new DockError("gbrain_install_failed", `the installed gbrain under ${location.packageDir} has no version`);
  return version;
}

/** Dependencies of a backed-up global package.json other than gbrain itself. */
export function otherGlobalDependencies(backupPackageDir: string): Record<string, string> {
  const pkg = readJsonObject(join(backupPackageDir, "package.json"));
  if (pkg.state !== "ok" || !pkg.value.dependencies || typeof pkg.value.dependencies !== "object") return {};
  const out: Record<string, string> = {};
  for (const [name, spec] of Object.entries(pkg.value.dependencies as Record<string, unknown>)) if (name !== "gbrain" && typeof spec === "string") out[name] = spec;
  return out;
}

/** gbrain's own migrations (the mechanical part of `gbrain post-upgrade`); throws on a non-zero exit. */
export async function runGbrainMigrations(gbrain: GbrainRunner, timeoutMs = 30 * 60_000): Promise<string> {
  const run = await gbrain.run(MIGRATE_ARGS, { timeoutMs, env: { GBRAIN_NO_AUTOPILOT_INSTALL: "1" } });
  if (run.timedOut) throw new DockError("gbrain_migrate_failed", `gbrain ${MIGRATE_ARGS.join(" ")} timed out after ${Math.round(timeoutMs / 60_000)} min`);
  if (run.exitCode !== 0) throw new DockError("gbrain_migrate_failed", `gbrain ${MIGRATE_ARGS.join(" ")} exited ${run.exitCode}: ${outputTail(run)}`);
  return outputTail(run, 1);
}

/** Real process runner for bun add. */
export const realExec: ExecFn = async (argv, opts) => {
  const child = Bun.spawn(argv, { env: opts.env, stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, opts.timeoutMs);
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const exitCode = await child.exited;
  clearTimeout(timer);
  return { exitCode: timedOut ? 124 : exitCode, stdout, stderr: timedOut ? `${stderr}\ntimed out after ${Math.round(opts.timeoutMs / 1000)}s` : stderr };
};
