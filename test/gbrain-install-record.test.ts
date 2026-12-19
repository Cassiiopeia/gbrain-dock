// Whose gbrain it is: only a record gbrain-dock wrote itself (or one the user asked for) counts; an equal install spec proves nothing.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { gbrainInstallMarkerPath, isGbrainInstalledByDock, markGbrainInstalledByDock, markGbrainManagedAtUserRequest, recordGbrainUpdate, settleLegacyInstallRecord } from "../src/core/gbrain-build.ts";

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

const cliOf = (ctx: Ctx) => join(ctx.home, ".bun", "install", "global", "node_modules", "gbrain", "src", "cli.ts");
const readRecord = (ctx: Ctx) => JSON.parse(readFileSync(gbrainInstallMarkerPath(ctx), "utf8"));

function writeInstallLog(ctx: Ctx, cli: string): void {
  mkdirSync(join(ctx.stateDir, "logs"), { recursive: true });
  writeFileSync(join(ctx.stateDir, "logs", "gbrain-dock.log"), `2026-12-01T10:00:00.000Z INFO [runtime-install] installed ${DOCK_SPEC} from https://registry.npmjs.org: ${cli}\n`);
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

  test.each([["a linked folder (the user's own clone)"], ["a home without gbrain"]])("%s is never recorded", (name) => {
    const ctx = name.startsWith("a linked") ? homeWithGlobalGbrain(DOCK_SPEC) : makeCtx({ home: join(mkdtempSync(join(tmpdir(), "gbrain-dock-record-")), "home") });
    if (name.startsWith("a linked")) {
      const packageDir = join(ctx.home, ".bun", "install", "global", "node_modules", "gbrain");
      const clone = join(ctx.home, "..", "clone");
      mkdirSync(join(clone, "src"), { recursive: true });
      writeFileSync(join(clone, "src", "cli.ts"), "// gbrain cli");
      rmSync(packageDir, { recursive: true });
      symlinkSync(clone, packageDir);
    }
    expect(settleLegacyInstallRecord(ctx)).toBe("no-record");
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
  });
});

describe("a gbrain gbrain-dock installed itself", () => {
  test("the install writes a record with its source, and that counts", () => {
    const ctx = homeWithGlobalGbrain();
    markGbrainInstalledByDock(ctx);
    expect(readRecord(ctx).source).toBe("dock-install");
    expect(isGbrainInstalledByDock(ctx)).toBe(true);
    expect(settleLegacyInstallRecord(ctx)).toBe("trusted");
  });

  test("a finished update the user asked for records that gbrain-dock manages it; an automatic one on a user's gbrain does not", () => {
    const record = { ref: "stable", commit: null, version: "1.0.0", installedAt: "2026-12-01T00:00:00.000Z" };
    const requested = homeWithGlobalGbrain();
    recordGbrainUpdate(requested, record, true);
    expect(readRecord(requested).source).toBe("user-requested");
    expect(isGbrainInstalledByDock(requested)).toBe(true);
    const automatic = homeWithGlobalGbrain();
    recordGbrainUpdate(automatic, record, false);
    expect(isGbrainInstalledByDock(automatic)).toBe(false);
  });

  test("taking over on request keeps a stronger record as it is", () => {
    const ctx = homeWithGlobalGbrain();
    markGbrainInstalledByDock(ctx);
    markGbrainManagedAtUserRequest(ctx);
    expect(readRecord(ctx).source).toBe("dock-install");
  });
});

describe("a record an older gbrain-dock left (no source)", () => {
  test("without an install log it is not trusted, and the old time is kept in the file", () => {
    const ctx = homeWithGlobalGbrain();
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(gbrainInstallMarkerPath(ctx), JSON.stringify({ installedAt: "2026-12-10T00:00:00.000Z" }));
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
    expect(settleLegacyInstallRecord(ctx)).toBe("not-trusted");
    expect(readRecord(ctx)).toMatchObject({ source: "unverified-legacy", claimedAt: "2026-12-10T00:00:00.000Z" });
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
    expect(settleLegacyInstallRecord(ctx)).toBe("not-trusted");
    expect(readRecord(ctx).claimedAt).toBe("2026-12-10T00:00:00.000Z");
  });

  test("an install log of gbrain-dock for that very gbrain proves it: trusted again", () => {
    const ctx = homeWithGlobalGbrain();
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(gbrainInstallMarkerPath(ctx), JSON.stringify({ installedAt: "2026-12-01T00:00:00.000Z" }));
    writeInstallLog(ctx, cliOf(ctx));
    expect(settleLegacyInstallRecord(ctx)).toBe("verified-by-install-log");
    expect(readRecord(ctx).source).toBe("dock-install");
    expect(isGbrainInstalledByDock(ctx)).toBe(true);
  });

  test("an install log for another gbrain folder proves nothing", () => {
    const ctx = homeWithGlobalGbrain();
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(gbrainInstallMarkerPath(ctx), JSON.stringify({ installedAt: "2026-12-01T00:00:00.000Z" }));
    writeInstallLog(ctx, join(ctx.home, "elsewhere", "gbrain", "src", "cli.ts"));
    expect(settleLegacyInstallRecord(ctx)).toBe("not-trusted");
    expect(isGbrainInstalledByDock(ctx)).toBe(false);
  });

  test("an old gbrain-dock that left no record but logged its install is recognised too", () => {
    const ctx = homeWithGlobalGbrain();
    writeInstallLog(ctx, cliOf(ctx));
    expect(settleLegacyInstallRecord(ctx)).toBe("verified-by-install-log");
    expect(isGbrainInstalledByDock(ctx)).toBe(true);
  });
});
