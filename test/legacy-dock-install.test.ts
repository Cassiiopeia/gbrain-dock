// A gbrain an older gbrain-dock installed left no marker: it is recognized by the spec bun recorded for it and marked without asking.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { gbrainInstallMarkerPath, isGbrainInstalledByDock, markGbrainInstalledByDock, markLegacyDockInstall } from "../src/core/gbrain-build.ts";

const DOCK_SPEC = "github:garrytan/gbrain#stable";

/** A home with a bun global gbrain whose package.json names `spec` (null: no dependency recorded). */
function homeWithGlobalGbrain(spec: string | null): Ctx {
  const ctx = makeCtx({ home: join(mkdtempSync(join(tmpdir(), "gbrain-dock-legacy-")), "home") });
  const globalDir = join(ctx.home, ".bun", "install", "global");
  mkdirSync(join(globalDir, "node_modules", "gbrain", "src"), { recursive: true });
  writeFileSync(join(globalDir, "node_modules", "gbrain", "src", "cli.ts"), "// gbrain cli");
  writeFileSync(join(globalDir, "package.json"), JSON.stringify({ dependencies: spec ? { gbrain: spec } : {} }));
  return ctx;
}

describe("a gbrain installed by an older gbrain-dock", () => {
  test("the spec gbrain-dock installs marks it as gbrain-dock's, once", () => {
    const ctx = homeWithGlobalGbrain(DOCK_SPEC);
    expect(ctx.config.gbrain.pinnedRef).toBe(DOCK_SPEC);
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
    expect(markLegacyDockInstall(ctx)).toBe(true);
    expect(existsSync(gbrainInstallMarkerPath(ctx))).toBe(true);
    expect(isGbrainInstalledByDock(ctx)).toBe(true);
    expect(markLegacyDockInstall(ctx)).toBe(false);
  });

  test.each([
    ["a commit of the user's choice", "github:garrytan/gbrain#0d6b29c730004b56713ce404bce6f8ece3d6fc8f"],
    ["no ref at all", "github:garrytan/gbrain"],
    ["a fork", "github:someone/gbrain#stable"],
    ["no gbrain dependency recorded", null],
  ])("%s is the user's own install: no marker", (_name, spec) => {
    const ctx = homeWithGlobalGbrain(spec);
    expect(markLegacyDockInstall(ctx)).toBe(false);
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
  });

  test("a linked folder (the user's own clone) and a home without gbrain are never marked", () => {
    const linked = homeWithGlobalGbrain(DOCK_SPEC);
    const packageDir = join(linked.home, ".bun", "install", "global", "node_modules", "gbrain");
    const clone = join(linked.home, "..", "clone");
    mkdirSync(join(clone, "src"), { recursive: true });
    writeFileSync(join(clone, "src", "cli.ts"), "// gbrain cli");
    // Replace the real folder by a link onto the clone
    rmSync(packageDir, { recursive: true });
    symlinkSync(clone, packageDir);
    expect(markLegacyDockInstall(linked)).toBe(false);

    const empty = makeCtx({ home: join(mkdtempSync(join(tmpdir(), "gbrain-dock-legacy-")), "home") });
    expect(markLegacyDockInstall(empty)).toBe(false);
  });

  test("a marker that is already there is left as it is", () => {
    const ctx = homeWithGlobalGbrain(DOCK_SPEC);
    markGbrainInstalledByDock(ctx);
    expect(markLegacyDockInstall(ctx)).toBe(false);
  });
});
