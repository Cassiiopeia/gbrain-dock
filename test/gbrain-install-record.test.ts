// Whose gbrain it is: only a record gbrain-dock wrote itself (or one the user asked for) counts; an equal install spec proves nothing.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { gbrainInstallMarkerPath, isGbrainInstalledByDock, settleLegacyInstallRecord } from "../src/core/gbrain-build.ts";

const DOCK_SPEC = "github:garrytan/gbrain#stable";

/** A home with a bun global gbrain whose package.json names `spec`. */
function homeWithGlobalGbrain(spec: string | null = DOCK_SPEC): Ctx {
  const ctx = makeCtx({ home: join(mkdtempSync(join(tmpdir(), "gbrain-dock-record-")), "home") });
  const globalDir = join(ctx.home, ".bun", "install", "global");
  mkdirSync(join(globalDir, "node_modules", "gbrain", "src"), { recursive: true });
  writeFileSync(join(globalDir, "node_modules", "gbrain", "src", "cli.ts"), "// gbrain cli");
  writeFileSync(join(globalDir, "package.json"), JSON.stringify({ dependencies: spec ? { gbrain: spec } : {} }));
  return ctx;
}



describe("a gbrain installed by hand with the same spec gbrain-dock uses", () => {
  test("stays the user's: no record is written, nothing counts as gbrain-dock's", () => {
    const ctx = homeWithGlobalGbrain(DOCK_SPEC);
    expect(ctx.config.gbrain.pinnedRef).toBe(DOCK_SPEC);
    expect(settleLegacyInstallRecord(ctx)).toBe("no-record");
    expect(existsSync(gbrainInstallMarkerPath(ctx))).toBe(false);
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
  });

  test("a version record alone (left by an update) is no proof either", () => {
    const ctx = homeWithGlobalGbrain(DOCK_SPEC);
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(join(ctx.stateDir, "gbrain-version.json"), JSON.stringify({ ref: "stable", commit: null, version: "1.0.0", installedAt: "2026-12-01T00:00:00.000Z" }));
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
  });

});
