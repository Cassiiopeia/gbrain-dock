// Saves gbrain has taken and not written yet, as its own server counts them. Read only: nothing here starts, retries or
// drops a save, and no page name or content is read.

import { access, constants, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { adminSession } from "../brains/admin.ts";
import type { Ctx } from "../core/context.ts";
import { LOOPBACK_HOST } from "../core/endpoints.ts";
import type { FetchLike } from "./probes.ts";

/** A save that waits longer than this is said on the dashboard; a normal one is written within seconds. */
export const WAITING_SHOWN_AFTER_SECONDS = 60;
/** gbrain repeats its line about a lock about every 30 s while a save waits for it. */
const LOCK_LINE_LASTS_MS = 120_000;
/** A disconnected network drive can hold a file check for long: past this the folder counts as out of reach. */
const FOLDER_CHECK_MS = 3_000;

export interface WaitingSaves {
  count: number;
  /** When the oldest one was taken (ISO time). */
  since: string | null;
  /** The folder gbrain locks while it writes, when it cannot be used; null when that is not the reason. */
  lockFolder: string | null;
  shownAfterSeconds: number;
}

export const NOTHING_WAITS: WaitingSaves = { count: 0, since: null, lockFolder: null, shownAfterSeconds: WAITING_SHOWN_AFTER_SECONDS };

const PERSISTENCE_LINE = "[persistence]";

/** gbrain names the page in its lines about a waiting save; a page name does not go into our log. */
export const withoutPageNames = (text: string): string =>
  text.includes(PERSISTENCE_LINE) ? text.split("\n").map((line) => (line.includes(PERSISTENCE_LINE) ? line.replace(/ slug=.*?(?= principal=| elapsed_ms=|;|$)/, "") : line)).join("\n") : text;

async function isUsableFolder(folder: string): Promise<boolean> {
  const check = async () => {
    if (!(await stat(folder)).isDirectory()) return false;
    await access(folder, constants.W_OK);
    return true;
  };
  return Promise.race([check().catch(() => false), Bun.sleep(FOLDER_CHECK_MS).then(() => false)]);
}

/** The folder of each source's writer lock, from gbrain's records; a source whose own drive is gone gives that source's folder. */
async function lockFolders(gbrainHome: string): Promise<string[]> {
  const records = join(gbrainHome, ".gbrain", "persistence", "managed-roots");
  const folders: string[] = [];
  for (const name of await readdir(records).catch(() => [] as string[])) {
    const owner = name.match(/\.([0-9a-f]{64})\.json$/)?.[1];
    if (!owner) continue;
    let root: string;
    try {
      root = String((JSON.parse(await readFile(join(records, name), "utf8")) as { root?: string }).root ?? "");
    } catch {
      // A record being rewritten right now is read at the next look
      continue;
    }
    if (!root) continue;
    const reservation = await readFile(join(dirname(root), `.gbrain-owner-${owner}.json`), "utf8").then((text) => JSON.parse(text) as { coordinationPath?: string }).catch(() => null);
    if (reservation?.coordinationPath) folders.push(dirname(reservation.coordinationPath));
    else if (!(await isUsableFolder(dirname(root)))) folders.push(root);
  }
  return [...new Set(folders)];
}

export class WaitingSavesReader {
  private session: ReturnType<typeof adminSession> | null = null;
  private server: { url: string; token: string } | null = null;
  private lockRefusedAt = -Infinity;

  constructor(private readonly ctx: Pick<Ctx, "config" | "gbrainHome" | "now">, private readonly fetchFn: FetchLike = fetch) {}

  /** Call at every start of gbrain-dock's own server, with the admin token that server was given. */
  follow(port: number, token: string): void {
    const bind = this.ctx.config.bind;
    this.server = { url: `http://${!bind || bind === "0.0.0.0" ? LOOPBACK_HOST : bind}:${port}`, token };
    this.session = null;
    this.lockRefusedAt = -Infinity;
  }

  /** Call with every piece of server output. */
  noteOutput(text: string): void {
    if (text.includes(PERSISTENCE_LINE) && text.includes("reason=writer_lock_unavailable")) this.lockRefusedAt = this.ctx.now().getTime();
  }

  private async indicators(): Promise<{ pending_writes?: number; oldest_pending_write_age_seconds?: number }> {
    const server = this.server!;
    const ask = async () => (await (this.session ??= adminSession(server.url, server.token, this.fetchFn)))<{ pending_writes?: number }>("/admin/api/health-indicators");
    const isKept = this.session !== null;
    try {
      return await ask();
    } catch (error) {
      // A sign-in kept from before may have run out: one new one, then the failure is the answer
      this.session = null;
      if (!isKept) throw error;
      return ask();
    }
  }

  async read(): Promise<WaitingSaves> {
    if (!this.server) return NOTHING_WAITS;
    const seen = await this.indicators();
    const [count, age] = [Number(seen.pending_writes ?? 0), Number(seen.oldest_pending_write_age_seconds ?? 0)];
    if (!count || age < WAITING_SHOWN_AFTER_SECONDS) return NOTHING_WAITS;
    const now = this.ctx.now().getTime();
    const folders = await lockFolders(this.ctx.gbrainHome);
    const usable = await Promise.all(folders.map(isUsableFolder));
    const isLockRefused = now - this.lockRefusedAt < LOCK_LINE_LASTS_MS;
    return { ...NOTHING_WAITS, count, since: new Date(now - age * 1000).toISOString(), lockFolder: folders.find((_, i) => !usable[i]) ?? (isLockRefused ? (folders[0] ?? null) : null) };
  }
}
