// Before the gbrain server starts with a database address from outside the brain's settings: one read-only look into
// it, then start without it, keep it, or do not start and say why.

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gbrainEnv, withSavedConfig, type Ctx } from "../core/context.ts";
import { DockError, type AddressNotice } from "../core/contract.ts";
import { brainDirOf, isOtherKind, isSameDatabase, keyIn, outsideAddress, readAddressRecord, targetOf, readBrainAddress, writeAddressRecord, type LookResult, type PlaceRecord } from "../core/database-address.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import { isAlive } from "./proc.ts";
import { SQL } from "bun";

/** A database that does not answer within this is not waited for. */
export const LOOK_TIMEOUT_MS = 5_000;

export type Look = { result: LookResult; pages?: number } | { result: "unreachable" };

export interface AddressCheck {
  hold: DockError | null;
  notice: AddressNotice | null;
  /** What was decided, for the log */
  line: string;
}

export interface AddressProbes {
  look?: (url: string, env: Ctx["env"]) => Promise<Look>;
  /** Pages of the brain in this folder; null when gbrain does not say */
  folderPages?: (ctx: Ctx) => Promise<number | null>;
}

/** A connection to where gbrain would go: the parts an address lacks come from PG*, a socket folder is used as one. */
function open(url: string, env: Ctx["env"]): SQL {
  const target = targetOf(url, env);
  if (!target) throw new Error("the address cannot be read");
  const read = new URL(url);
  const isHere = target.host.startsWith("/") || ["localhost", "127.0.0.1", "::1"].includes(target.host);
  const mode = read.searchParams.get("sslmode") ?? (isHere ? "disable" : "require");
  return new SQL({
    adapter: "postgres",
    ...(target.host.startsWith("/") ? { path: `${target.host}/.s.PGSQL.${target.port}` } : { hostname: target.host, port: Number(target.port) }),
    database: target.database,
    username: target.user,
    password: decodeURIComponent(read.password) || read.searchParams.get("password") || env.PGPASSWORD || "",
    tls: mode === "disable" ? false : { rejectUnauthorized: mode === "verify-full" },
    max: 1,
    connectionTimeout: LOOK_TIMEOUT_MS / 1000,
  });
}

/** One connection, one read-only transaction: first the catalog, and rows only when gbrain's tables are there. */
export async function lookInto(url: string, env: Ctx["env"] = {}): Promise<Look> {
  // gbrain's server database is PostgreSQL: an address of another kind holds none of its memory
  if (isOtherKind(url)) return { result: "none" };
  // One that does not parse cleanly is not connected to
  if (!targetOf(url, env)) return { result: "unreachable" };
  let sql: SQL | null = null;
  let hasGbrain = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    sql = open(url, env);
    const look = sql.begin("read only", async (tx): Promise<Look> => {
      await tx.unsafe(`SET LOCAL statement_timeout = ${LOOK_TIMEOUT_MS}`);
      const [has] = await tx`SELECT to_regclass('pages') IS NOT NULL AND to_regclass('content_chunks') IS NOT NULL AS gbrain, to_regclass('facts') IS NOT NULL AS facts,
        EXISTS(SELECT 1 FROM pg_class p JOIN pg_class c ON c.relnamespace = p.relnamespace WHERE p.relname = 'pages' AND c.relname = 'content_chunks' AND p.relkind = 'r' AND c.relkind = 'r') AS anywhere,
        (SELECT count(*)::int FROM pg_class p JOIN pg_class c ON c.relnamespace = p.relnamespace WHERE p.relname = 'pages' AND c.relname = 'content_chunks' AND p.relkind = 'r' AND c.relkind = 'r') AS copies`;
      // Tables in a schema this connection does not search: gbrain set up to search it would find them
      if (!has.gbrain) return { result: has.anywhere ? "unreadable" : "none" };
      hasGbrain = true;
      const [pages] = await tx`SELECT count(*)::int AS count, row_security_active('pages') AS filtered FROM pages`;
      const [facts] = has.facts ? await tx`SELECT count(*)::int AS count, row_security_active('facts') AS filtered FROM facts` : [{ count: 0, filtered: false }];
      if (pages.count || facts.count) return { result: "memory", pages: pages.count };
      // gbrain turns row security on: an account that does not own the tables sees no rows where there are some
      // A second set of gbrain's tables, in another schema, may be the one gbrain is set up to search
      return { result: pages.filtered || facts.filtered || has.copies > 1 ? "unreadable" : "empty" };
    });
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("too slow")), LOOK_TIMEOUT_MS)));
    return await Promise.race([look, late]);
  } catch {
    // Said apart: tables that are there and cannot be read, and a database that did not answer
    return { result: hasGbrain ? "unreadable" : "unreachable" };
  } finally {
    clearTimeout(timer);
    await sql?.close({ timeout: 0 }).catch(() => {});
  }
}

/**
 * Pages of the brain in this folder, without writing to it: any gbrain command brings an older brain up to date as it
 * opens it, so a built-in one is counted in a copy that is removed again, and a PostgreSQL one by the read-only look.
 */
async function folderPagesOf(ctx: Ctx): Promise<number | null> {
  const brain = readBrainAddress(brainDirOf(ctx.gbrainHome));
  if (brain.kind === "settingsAddress") {
    const look = await lookInto(brain.url!, gbrainEnv(ctx));
    return look.result === "memory" ? look.pages! : look.result === "empty" ? 0 : null;
  }
  const home = join(ctx.stateDir, "run", `count-${process.pid}`);
  const copy = brainDirOf(home);
  try {
    mkdirSync(copy, { recursive: true });
    const settings = JSON.parse(readFileSync(join(brainDirOf(ctx.gbrainHome), "config.json"), "utf8")) as { database_path?: string };
    cpSync(settings.database_path ?? join(brainDirOf(ctx.gbrainHome), "brain.pglite"), join(copy, "brain.pglite"), { recursive: true });
    writeFileSync(join(copy, "config.json"), JSON.stringify({ ...settings, database_path: join(copy, "brain.pglite") }), { mode: 0o600 });
    const run = await makeGbrainRunner({ ...ctx, gbrainHome: home }).run(["stats", "--json"], { timeoutMs: 120_000 });
    const pages = (run.json as { page_count?: unknown } | null)?.page_count;
    return run.exitCode === 0 && typeof pages === "number" ? pages : null;
  } catch {
    // A brain that cannot be copied is not counted: the person is then asked
    return null;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/**
 * Copies a count, or an export of a brain repair, left behind when its process was killed, each holding the memory: removed from this run folder, unless
 * the process that made one is still running. A link is not a copy and is left alone.
 */
export function removeLeftCounts(stateDir: string, log: (line: string) => void): void {
  const run = join(stateDir, "run");
  let entries;
  try {
    entries = readdirSync(run, { withFileTypes: true });
  } catch {
    return; // no run folder yet: nothing was left
  }
  for (const entry of entries) {
    const pid = /^(?:count|repair-export)-(\d+)$/.exec(entry.name)?.[1];
    if (!pid || !entry.isDirectory() || isAlive(Number(pid))) continue;
    try {
      rmSync(join(run, entry.name), { recursive: true, force: true });
      log(`removed ${entry.name}, a temporary copy of brain data that was left behind`);
    } catch (e) {
      // Still open somewhere: tried again at the next start
      log(`could not remove the temporary copy ${entry.name}: ${(e as Error).message}`);
    }
  }
}

export async function checkDatabaseAddress(ctx: Ctx, probes: AddressProbes = {}): Promise<AddressCheck | null> {
  const brainDir = brainDirOf(ctx.gbrainHome);
  const found = outsideAddress(brainDir, ctx.env);
  if (!found) return null;
  const brain = readBrainAddress(brainDir);
  const { variable, place, url } = found;
  const said = { variable, place };
  const record = readAddressRecord(ctx.stateDir);
  const key = keyIn(record, found);
  const known: PlaceRecord = { ...record.places[key], variable, place };
  delete record.held;

  const done = (hold: DockError | null, notice: AddressNotice | null, why: string): AddressCheck => {
    if (known.result || known.folderUsed || hold) record.places[key] = known;
    writeAddressRecord(ctx.stateDir, record);
    return { hold, notice, line: `${variable} names ${place || m("database-address.unreadable", undefined, "en")}; ${why}` };
  };
  const start = (kind: AddressNotice["kind"] | null, why: string) => done(null, kind && { kind, ...said }, why);
  const holdFor = (kind: AddressNotice["kind"], folderPages: number | null, why: string) => {
    record.held = { key, brainDir };
    const hasFolderBrain = brain.kind !== "noBrain" && (brain.kind === "settingsAddress" || brain.hasBuiltInDatabase);
    const notice: AddressNotice = { kind, ...said, pages: known.pages, folderPages, hasFolderBrain };
    return done(new DockError("bad_arguments", m("shown.server.addressHeld", said)), notice, `${why}; gbrain is not started and nothing is changed`);
  };

  if (brain.kind === "unclear") {
    record.held = { key, brainDir };
    const hold = new DockError("bad_arguments", m(brain.isReadable && brain.hasBuiltInDatabase ? "shown.server.addressSettingsUnclear" : "shown.server.addressSettingsBroken", { variable, place: place || m("database-address.unreadable"), file: join(brainDir, "config.json") }));
    return done(hold, { kind: "heldSettings", ...said }, "the brain's settings do not say where its memory is; gbrain is not started and nothing is changed");
  }
  if (brain.kind === "variableOnly") return start("kept", "the brain's settings name no address, so it is used as before");
  // The settings' own database under a variable too is nothing to report
  if (brain.kind === "settingsAddress" && isSameDatabase(brain.url!, url, ctx.env)) return start(null, "it is the database the brain's settings name");
  if (known.chosen) return start(null, "the person chose the brain in this folder; it is not used");

  if (!known.result) {
    const look = await (probes.look ?? lookInto)(url, ctx.env);
    if (look.result !== "unreachable") Object.assign(known, look);
  }
  const hasSettingsBrain = brain.kind === "settingsAddress";
  const countFolder = async () => (hasSettingsBrain || brain.hasBuiltInDatabase ? await (probes.folderPages ?? folderPagesOf)(ctx) : 0);

  if (known.result === "none") return start(null, "it holds nothing of gbrain and is not used");
  if (known.result === "empty") return start("notUsed", "it holds gbrain tables without memory and is not used");
  if (known.result === "memory" || known.result === "unreadable") {
    // This folder's brain has been in use since: nothing is held or merged, the person is told
    if (known.folderUsed) return start("memoryThere", "memory may be there; this folder's brain is in use, so it is only said");
    if (known.result === "memory" && brain.kind === "builtIn" && !brain.hasBuiltInDatabase) return start("kept", "it holds this brain's memory, so it is used as before");
    const kind = known.result === "memory" ? "heldMemory" : "heldUnreadable";
    return holdFor(kind, await countFolder(), known.result === "memory" ? "it holds memory" : "gbrain's tables there cannot be read");
  }
  // No answer. A brain in use goes on; an empty one would split the memory in two places
  const pages = hasSettingsBrain || known.folderUsed ? null : await countFolder();
  if (!hasSettingsBrain && !known.folderUsed && !pages) return holdFor("heldUnreached", pages, "it could not be looked into and this folder has no memory");
  known.folderUsed = true;
  return start("unreached", "it could not be looked into and is not used");
}

/** The check as the server runs it before each start, keeping what the dashboard shows about it. */
export class AddressGate {
  notice: AddressNotice | null = null;

  /** The reason not to start gbrain, when there is one. */
  async check(ctx: Ctx, log: (line: string) => void): Promise<DockError | null> {
    this.notice = null;
    removeLeftCounts(ctx.stateDir, log);
    const result = await checkDatabaseAddress(withSavedConfig(ctx));
    if (!result) return null;
    log(result.line);
    this.notice = result.notice;
    return result.hold;
  }
}
