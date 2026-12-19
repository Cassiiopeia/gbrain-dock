// Folders that hold GBrain's or a tool's own data: never offered as document folders, and a manual add asks first.

import { join, relative } from "node:path";
import type { Ctx } from "./context.ts";
import { hostPlatform } from "./platform.ts";

export type InternalFolderKind = "engine-data" | "app-state" | "tool-folder";

type InternalFolderContext = Pick<Ctx, "home" | "gbrainHome" | "stateDir">;

/**
 * Which kind of own-data folder path is, or null for an ordinary folder.
 * engine-data: <gbrainHome>/.gbrain and <home>/.gbrain | app-state: the state folder | tool-folder: any dot folder directly under home
 */
export function internalFolderKind(ctx: InternalFolderContext, path: string): InternalFolderKind | null {
  // A "*" pattern is judged by the folder before the star
  const starAt = path.indexOf("*");
  const folder = (starAt < 0 ? path : path.slice(0, starAt)).trim();
  if (!folder) return null;
  const isInside = (parent: string) => hostPlatform.contains(parent, folder);
  if (isInside(join(ctx.gbrainHome, ".gbrain")) || isInside(join(ctx.home, ".gbrain"))) return "engine-data";
  if (isInside(ctx.stateDir)) return "app-state";
  if (!isInside(ctx.home)) return null;
  const firstFolderUnderHome = relative(ctx.home, folder).split(/[\\/]/)[0];
  return firstFolderUnderHome.startsWith(".") ? "tool-folder" : null;
}

export function isInternalFolder(ctx: InternalFolderContext, path: string): boolean {
  return internalFolderKind(ctx, path) !== null;
}
