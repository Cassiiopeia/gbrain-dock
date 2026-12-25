// Installing a gbrain ref with `bun add -g` and running gbrain's own migrations afterwards.

import { m } from "./i18n.ts";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DockError } from "./contract.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import type { GbrainRunner } from "./gbrain.ts";
import { readVersionFile, type GbrainPackageLocation } from "./gbrain-build.ts";
import { execWithTlsFallback } from "./tls.ts";
import { spawnHidden } from "./hidden-process.ts";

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
  if (run.exitCode !== 0) throw new DockError("gbrain_install_failed", m("update.error.addExit", { spec, code: run.exitCode, output: outputTail(run) }));
  if (!existsSync(join(location.packageDir, "src", "cli.ts"))) throw new DockError("gbrain_install_failed", m("update.error.addMissing", { spec, file: join(location.packageDir, "src", "cli.ts") }));
  const version = readVersionFile(location.packageDir);
  if (!version) throw new DockError("gbrain_install_failed", m("update.error.noVersion", { dir: location.packageDir }));
  return version;
}

/** Longest time the check before an update may take; the server is still running while it waits. */
export const INSTALL_CHECK_TIMEOUT_MS = 5 * 60_000;
/** Package names listed in a reason before "and N more". */
const LISTED_PACKAGES = 4;

/** Packages bun reports as not resolvable ("error: openai@^4.0.0 failed to resolve"): missing from the registry or mirror, or unreachable. */
export function unresolvedPackages(run: { stdout: string; stderr: string }): string[] {
  const names = [...`${run.stderr}\n${run.stdout}`.matchAll(/^error: (\S+) failed to resolve/gm)].map((match) => match[1]);
  return [...new Set(names)];
}

/** Why a check failed, in plain words (the raw bun lines come last). */
export function installCheckReason(run: { exitCode: number; stdout: string; stderr: string }): string {
  if (run.exitCode === 124) return m("update.error.bunSlow", { minutes: Math.round(INSTALL_CHECK_TIMEOUT_MS / 60_000) });
  const missing = unresolvedPackages(run);
  if (missing.length) {
    const rest = missing.length - LISTED_PACKAGES;
    return m("update.error.bunPackages", { count: missing.length, names: `${missing.slice(0, LISTED_PACKAGES).join(", ")}${rest > 0 ? ` +${rest}` : ""}` });
  }
  return m("update.error.bunExit", { code: run.exitCode, output: outputTail(run) });
}

/**
 * Whether bun can fetch the target and every package it needs, before anything is stopped: `bun add -g --dry-run` resolves and
 * downloads them into bun's cache and installs nothing (the global folder stays as it is). The real install then reads the warm cache.
 */
export async function checkGbrainInstallable(
  location: GbrainPackageLocation,
  spec: string,
  opts: { bun: string; env: Record<string, string>; exec: ExecFn; timeoutMs?: number },
): Promise<void> {
  const env = { ...opts.env, BUN_INSTALL: location.bunInstall };
  const { run } = await execWithTlsFallback(opts.exec, [opts.bun, ...BUN_ADD_ARGS, "--dry-run", spec], { env, timeoutMs: opts.timeoutMs ?? INSTALL_CHECK_TIMEOUT_MS }, `bun add -g --dry-run ${spec}`);
  if (run.exitCode !== 0) throw new DockError("gbrain_install_unavailable", installCheckReason(run));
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
  if (run.timedOut) throw new DockError("gbrain_migrate_failed", m("update.error.migrateTimeout", { command: `gbrain ${MIGRATE_ARGS.join(" ")}`, minutes: Math.round(timeoutMs / 60_000) }));
  if (run.exitCode !== 0) throw new DockError("gbrain_migrate_failed", m("update.error.migrateExit", { command: `gbrain ${MIGRATE_ARGS.join(" ")}`, code: run.exitCode, output: outputTail(run) }));
  return outputTail(run, 1);
}

/** Real process runner for bun add. */
export const realExec: ExecFn = async (argv, opts) => {
  const child = spawnHidden(argv, { env: opts.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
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
