// Before the gbrain server starts with a database address from outside the brain's settings: a read-only look into
// it, then start without it, keep it, or do not start and say why.

import { join } from "node:path";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import type { AddressNotice } from "../core/contract.ts";
import { addressKey, addressRecordPath, brainDirOf, outsideAddress, placeOf, readBrainAddress, type AddressFinding } from "../core/database-address.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { openByUrl } from "../database/checks.ts";

export interface AddressCheck {
  hold: DockError | null;
  notice: AddressNotice | null;
  /** What was decided, for the log */
  line: string;
}

export async function findMemory(url: string): Promise<AddressFinding> {
  // gbrain's server database is PostgreSQL: an address of another kind holds none of its memory
  if (!/^postgres(ql)?:\/\//i.test(url)) return "none";
  let sql: ReturnType<typeof openByUrl> | null = null;
  try {
    sql = openByUrl(url, "");
    const [has] = await sql`SELECT to_regclass('pages') IS NOT NULL AND to_regclass('content_chunks') IS NOT NULL AS gbrain, to_regclass('facts') IS NOT NULL AS facts`;
    if (!has.gbrain) return "none";
    const [pages] = await sql`SELECT EXISTS(SELECT 1 FROM pages) AS any, row_security_active('pages') AS filtered`;
    if (pages.any) return "memory";
    const [facts] = has.facts ? await sql`SELECT EXISTS(SELECT 1 FROM facts) AS any, row_security_active('facts') AS filtered` : [{ any: false, filtered: false }];
    if (facts.any) return "memory";
    // gbrain turns row security on: an account that does not own the tables sees no rows where there are some
    return pages.filtered || facts.filtered ? "unknown" : "tables";
  } catch {
    // Not reached, not allowed to read, or an address that cannot be read: nothing is known
    return "unknown";
  } finally {
    await sql?.close().catch(() => {});
  }
}

export async function checkDatabaseAddress(ctx: Ctx, find: (url: string) => Promise<AddressFinding> = findMemory): Promise<AddressCheck | null> {
  const brainDir = brainDirOf(ctx.gbrainHome);
  const found = outsideAddress(brainDir, ctx.env);
  if (!found) return null;
  const brain = readBrainAddress(brainDir);
  const { variable, place } = found;
  const said = { variable, place };
  const about = `${variable} names ${place}`;
  const hold = (key: string, why: string): AddressCheck => ({ hold: new DockError("bad_arguments", m(`shown.server.${key}`, { ...said, file: join(brainDir, "config.json") })), notice: null, line: `${about}; ${why}; gbrain is not started and nothing is changed` });
  const start = (notice: AddressNotice["kind"] | null, why: string): AddressCheck => ({ hold: null, notice: notice && { kind: notice, ...said }, line: `${about}; ${why}` });

  if (brain.kind === "unclear") return hold("addressSettingsUnclear", "the brain's settings do not say where its memory is");
  if (brain.kind === "variableOnly") return start("kept", "the brain's settings name no address, so it is used as before");
  // The settings' own database under a variable too is nothing to report
  if (brain.kind === "settingsAddress" && brain.url && placeOf(brain.url) === place) return start(null, "it is the database the brain's settings name");

  const finding = await find(found.url);
  if (brain.kind !== "settingsAddress") {
    writeTextAtomic(addressRecordPath(ctx.stateDir), JSON.stringify({ key: addressKey(found.url), finding }), { private: true });
    if (finding === "unknown") return hold("addressUnchecked", "it could not be checked for memory");
    if (finding === "memory") return brain.hasBuiltInDatabase ? hold("addressHoldsMemory", "it holds memory and this computer has its own brain too") : start("kept", "it holds this brain's memory, so it is used as before");
  }
  return start(finding === "tables" || finding === "memory" ? "notUsed" : null, "it was not written for this brain and is not used");
}

/** The check as the server runs it before each start, keeping what the dashboard shows about it. */
export class AddressGate {
  notice: AddressNotice | null = null;

  /** The reason not to start gbrain, when there is one. */
  async check(ctx: Ctx, log: (line: string) => void): Promise<DockError | null> {
    this.notice = null;
    const result = await checkDatabaseAddress(withSavedConfig(ctx));
    if (!result) return null;
    log(result.line);
    this.notice = result.notice;
    return result.hold;
  }
}
