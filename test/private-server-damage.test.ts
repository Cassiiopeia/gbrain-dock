// Only broken content may lead to a new data folder; a file that could not be read never does.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyMissingFiles, readOwedAttachments } from "../src/backup/attachments.ts";
import { finishDamagedRestore } from "../src/backup/damaged-restore.ts";
import { brainDir } from "../src/core/brain.ts";
import { m } from "../src/core/i18n.ts";
import { isBrainBackupPath } from "../src/core/gbrain-backup.ts";
import { PENDING_RESTORE_FILE, writePendingRestore } from "../src/core/pending-restore.ts";
import { isTokenPending, unfinishedMoveBackHold } from "../src/database/move-back-journal.ts";
import { fakeGbrain, tempCtx } from "./engine-helpers.ts";
import { createBackup } from "../src/backup/create.ts";
import { finishSwap, isDamagedDatabase } from "../src/database/private-server-swap.ts";

const noControlFile = (reason: string) =>
  `the database server did not start: postgres: could not find the database system\nExpected to find it in the directory "/x/data",\nbut could not open file "/x/data/global/pg_control": ${reason}`;

const CASES: [message: string, isDamaged: boolean][] = [
  [noControlFile("No such file or directory"), true],
  [noControlFile("Operation not permitted"), false],
  [noControlFile("Permission denied"), false],
  [noControlFile("Access is denied."), false],
  [noControlFile("Resource busy"), false],
  [noControlFile("some error nobody listed"), false],
  ['PANIC:  could not read file "global/pg_control": Input/output error', false],
  ['PANIC:  could not read file "global/pg_control": read 100 of 8192', true],
  ["PANIC:  could not locate a valid checkpoint record", true],
  ['FATAL:  could not open file "global/pg_control": The process cannot access the file because it is being used by another process.', false],
  ['FATAL:  could not read block 3 in file "base/1/2": sharing violation', false],
  ["FATAL:  incorrect checksum in control file", true],
  ["Dock's database is damaged: PG_VERSION is missing in /x/data", true],
  ["Dock's database folder cannot be read (EPERM): /x/data", false],
  ["FATAL:  database files are incompatible with server\nDETAIL:  The data directory was initialized by PostgreSQL version 17, which is not compatible with this version 18.", false],
  ["FATAL:  database files are incompatible with server\nDETAIL:  The database cluster was initialized with PG_CONTROL_VERSION 1300, but the server was compiled with PG_CONTROL_VERSION 1700.", false],
  ["PANIC:  something new", false],
];

test.each(CASES)("%s", (message, isDamaged) => expect(isDamagedDatabase(message)).toBe(isDamaged));

test("a restore that stopped after its switch holds the server and finishes at a later try", async () => {
  const ctx = tempCtx();
  mkdirSync(brainDir(ctx), { recursive: true });
  const backup = { name: "gbrain-test", gbrainVersion: "1.0.0.0", outsideFolders: [], marks: [], storagePath: null } as never;
  writePendingRestore(brainDir(ctx), { backup, setAside: `${brainDir(ctx)}.aside`, isConfigDamaged: false, isGivingUpUpdateRecovery: false });
  let isUpgradeBroken = true;
  const runner = fakeGbrain((args) => (args[0] === "--version" ? { stdout: "2.0.0.0" } : { exitCode: isUpgradeBroken && args[0] === "apply-migrations" ? 1 : 0 }), false);
  const deps = { runner: () => runner };

  await expect(finishDamagedRestore(ctx, deps)).rejects.toThrow(m("rare.upgradeFailed"));
  expect(unfinishedMoveBackHold(ctx)?.message).toContain(m("rare.upgradeFailed"));
  // The record stays with this brain only: a backup made now does not carry it
  expect(isBrainBackupPath(brainDir(ctx), `${brainDir(ctx)}/${PENDING_RESTORE_FILE}`)).toBe(false);

  isUpgradeBroken = false;
  expect(await finishDamagedRestore(ctx, deps)).not.toBeNull();
  expect(unfinishedMoveBackHold(ctx)).toBeNull();
  expect(isTokenPending(ctx)).toBe(true);
});

test("attachments on a drive that is not there do not hold the server, and no folder is made for them", async () => {
  const ctx = tempCtx();
  mkdirSync(brainDir(ctx), { recursive: true });
  // A drive that is not there: a volume on macOS and Linux, a drive letter nothing uses on Windows
  const unusedLetter = [..."QRSTUVWXYZ"].find((letter) => !existsSync(`${letter}:\\`));
  const storagePath = process.platform === "win32" ? `${unusedLetter}:\\gbrain-dock-test\\attachments` : "/Volumes/gbrain-dock-test-drive-not-there/attachments";
  const backup = { name: "gbrain-test", gbrainVersion: "1.0.0.0", outsideFolders: [], marks: [], storagePath } as never;
  writePendingRestore(brainDir(ctx), { backup, setAside: `${brainDir(ctx)}.aside`, isConfigDamaged: false, isGivingUpUpdateRecovery: false });

  await finishDamagedRestore(ctx, { runner: () => fakeGbrain(() => ({ stdout: "1.0.0.0" }), false) });
  expect(unfinishedMoveBackHold(ctx)).toBeNull();
  expect(readOwedAttachments(ctx)).toMatchObject({ storagePath, failure: m("rare.attachmentsDriveGone") });
  expect(existsSync(storagePath)).toBe(false);
});

test("a record that cannot be read holds the server instead of counting as nothing to do", async () => {
  const ctx = tempCtx();
  mkdirSync(brainDir(ctx), { recursive: true });
  writeFileSync(join(brainDir(ctx), PENDING_RESTORE_FILE), "{ cut");
  expect(unfinishedMoveBackHold(ctx)?.message).toContain(PENDING_RESTORE_FILE);
  await expect(finishDamagedRestore(ctx, { runner: () => fakeGbrain(() => ({}), false) })).rejects.toThrow(PENDING_RESTORE_FILE);
});

test("a source that could not be re-stamped, or a gbrain that gives no version, keeps the restore owed", async () => {
  const ctx = tempCtx();
  mkdirSync(brainDir(ctx), { recursive: true });
  const backup = { name: "gbrain-test", gbrainVersion: "1.0.0.0", outsideFolders: [], marks: [], storagePath: null } as never;
  writePendingRestore(brainDir(ctx), { backup, setAside: `${brainDir(ctx)}.aside`, isConfigDamaged: false, isGivingUpUpdateRecovery: false });
  const unbound = fakeGbrain((args) => (args[1] === "list" ? { json: { sources: [{ id: "notes" }] } } : args[0] === "--version" ? { stdout: "1.0.0.0" } : { exitCode: 1, stderr: "transfer refused" }));
  await expect(finishDamagedRestore(ctx, { runner: () => unbound })).rejects.toThrow("transfer refused");
  await expect(finishDamagedRestore(ctx, { runner: () => fakeGbrain(() => ({}), false) })).rejects.toThrow(m("rare.upgradeFailed"));
  expect(unfinishedMoveBackHold(ctx)).not.toBeNull();
  // A source whose folder is gone does not keep the brain off
  const gone = fakeGbrain((args) => (args[1] === "list" ? { json: { sources: [{ id: "notes", local_path: join(ctx.home, "not-there") }] } } : args[0] === "--version" ? { stdout: "1.0.0.0" } : { exitCode: args[0] === "sources" ? 1 : 0 }));
  // Nor is a backup of the half-finished brain made
  await expect(createBackup(ctx, { runner: () => unbound, runJob: (_label, run) => run() })).rejects.toThrow(m("rare.upgradeFailed"));
  expect(await finishDamagedRestore(ctx, { runner: () => gone })).not.toBeNull();
});

test("a cut folder switch holds the server, and a record of it that cannot be read is not nothing", () => {
  const ctx = tempCtx();
  mkdirSync(ctx.stateDir, { recursive: true });
  writeFileSync(join(ctx.stateDir, "restore-swap.json"), "{ cut");
  expect(unfinishedMoveBackHold(ctx)).not.toBeNull();
  expect(() => finishSwap(ctx)).toThrow("restore-swap.json");
});

test("a file half copied by a cut try is copied again", () => {
  const ctx = tempCtx();
  const from = join(ctx.home, "from");
  const to = join(ctx.home, "to");
  mkdirSync(join(from, "a"), { recursive: true });
  writeFileSync(join(from, "a", "file"), "whole");
  mkdirSync(join(to, "a"), { recursive: true });
  writeFileSync(join(to, "a", "file.gbrain-dock-partial"), "wh");
  copyMissingFiles(from, to);
  expect(readFileSync(join(to, "a", "file"), "utf8")).toBe("whole");
});
