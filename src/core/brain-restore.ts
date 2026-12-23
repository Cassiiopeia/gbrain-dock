// Moving an existing brain folder into gbrain-dock (a brain kept from an earlier setup, a backup, another tool's brain):
// the current brain is set aside (renamed, never deleted), the given folder is copied in (the source stays as it is),
// gbrain's relocated-root re-stamp runs for every source, and a new gbrain-dock MCP token is issued in that brain.
// The server must be stopped while this runs (gbrain-dock serve runs it as a maintenance job).

import { cpSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type FolderMark, restoreFolderMarks } from "../database/move-back-sources.ts";
import { REPLACED_MARK } from "../database/aside-folder.ts";
import { isBrainMadeByDock, recordSetAside } from "../uninstall/manifest.ts";
import { brainDir } from "./brain.ts";
import { describeRebind, rebindRelocatedSources } from "./brain-rebind.ts";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { isBrainBackupPath, moveDir } from "./gbrain-backup.ts";
import type { GbrainRunner } from "./gbrain.ts";
import { detectIndent, readJsonObject, readText, stamp, writeJsonAtomic } from "./fsutil.ts";

export interface BrainRestorePlan {
  from: string;
  target: string;
  /** Where the current brain goes; null when there is none. */
  setAside: string | null;
  /** A PostgreSQL brain restored into another database than the copied folder names. */
  databaseUrl?: string;
  /** Outside source folders' ownership marks of the brain being put back. */
  marks?: FolderMark[];
}

export const planReplacedFolder = (ctx: Pick<Ctx, "now">, brain: string) => `${brain}${REPLACED_MARK}${stamp(ctx.now())}`;

export function planBrainRestore(ctx: Ctx, from: string): BrainRestorePlan {
  const source = resolve(from);
  const target = brainDir(ctx);
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new DockError("bad_arguments", `${source} is not a folder`, "gbrain-dock brain restore --from <brain folder (.gbrain)>");
  if (!existsSync(join(source, "config.json")) || !existsSync(join(source, "brain.pglite"))) {
    throw new DockError("bad_arguments", `${source} is not a gbrain brain folder (config.json and brain.pglite are missing)`, "point --from at the .gbrain folder");
  }
  if (resolve(source).toLowerCase() === resolve(target).toLowerCase()) throw new DockError("bad_arguments", `${source} is already the brain gbrain-dock uses`);
  return { from: source, target, setAside: existsSync(target) ? planReplacedFolder(ctx, target) : null };
}

/** The steps; each returns what it did. `issueToken` issues gbrain-dock's MCP token in the restored brain. */
export async function restoreBrain(
  ctx: Ctx,
  plan: BrainRestorePlan,
  gbrain: GbrainRunner,
  issueToken: (ctx: Ctx, gbrain: GbrainRunner) => Promise<void>,
): Promise<string[]> {
  const done: string[] = [];
  if (plan.setAside) {
    // Whose brain the folder holds, asked before it moves: the one put in its place is new
    recordSetAside(ctx, plan.target, plan.setAside, isBrainMadeByDock(ctx, plan.target));
    await moveDir(plan.target, plan.setAside);
    done.push(`current brain set aside at ${plan.setAside}`);
  }
  cpSync(plan.from, plan.target, { recursive: true, filter: (src) => isBrainBackupPath(plan.from, src) });
  done.push(`copied ${plan.from}`);
  // Before any gbrain command: gbrain refuses a folder that carries another brain's marks
  if (plan.marks) restoreFolderMarks(plan.marks);
  // A brain copied from another home records its database there; point it at its new place.
  const configPath = join(plan.target, "config.json");
  const config = readJsonObject(configPath);
  const database = join(plan.target, "brain.pglite");
  if (config.state === "ok" && typeof config.value.database_path === "string" && resolve(config.value.database_path).toLowerCase() !== database.toLowerCase()) {
    writeJsonAtomic(configPath, { ...config.value, database_path: database }, { indent: detectIndent(readText(configPath)) });
    done.push(`database_path set to ${database}`);
  }
  if (plan.databaseUrl && config.state === "ok") writeJsonAtomic(configPath, { ...config.value, database_url: plan.databaseUrl }, { indent: detectIndent(readText(configPath)) });
  done.push(describeRebind(await rebindRelocatedSources(gbrain)));
  await issueToken(ctx, gbrain);
  done.push(`new MCP token ${ctx.config.gbrain.tokenName} issued`);
  return done;
}
