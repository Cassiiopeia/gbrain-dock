import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planGbrainInstall } from "../src/commands/setup-install.ts";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import { locateGbrainPackage } from "../src/core/gbrain-build.ts";
import { findGbrainCli, findGbrainCliOnPath, findGbrainOnPath } from "../src/core/gbrain.ts";

// Links and shell wrappers need a Unix shell; Windows shims are not covered here.
const unixTest = process.platform === "win32" ? test.skip : test;

/** A home with no gbrain of its own and a PATH folder holding `gbrain`; isolation is switched off like in a real install. */
function realRunWithPath(): { ctx: Ctx; bin: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), "gbrain-dock-path-"));
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const ctx = { ...makeCtx({ home: join(root, "home") }), isolated: false, env: { PATH: bin } };
  return { ctx, bin, root };
}

function cloneWithCli(root: string): string {
  const cli = join(root, "clone", "src", "cli.ts");
  mkdirSync(join(root, "clone", "src"), { recursive: true });
  writeFileSync(cli, "// gbrain cli");
  return cli;
}

describe("a gbrain that is only on PATH", () => {
  unixTest("a wrapper script that runs a clone's cli.ts is found, so no second copy is installed", () => {
    const { ctx, bin, root } = realRunWithPath();
    const cli = cloneWithCli(root);
    writeFileSync(join(bin, "gbrain"), `#!/bin/sh\nexec bun "${cli}" "$@"\n`);
    chmodSync(join(bin, "gbrain"), 0o755);
    expect(findGbrainCli(ctx)).toBe(cli);
    expect(planGbrainInstall(ctx, { installMissing: true }, "bun", !!findGbrainCli(ctx))).toEqual([]);
  });

  unixTest("a link to cli.ts is followed to the real file", () => {
    const { ctx, bin, root } = realRunWithPath();
    const cli = cloneWithCli(root);
    symlinkSync(cli, join(bin, "gbrain"));
    chmodSync(cli, 0o755);
    expect(findGbrainCliOnPath(ctx)).toBe(realpathSync(cli));
  });

  unixTest("a gbrain whose cli.ts cannot be found is warned about, never installed over", () => {
    const { ctx, bin } = realRunWithPath();
    writeFileSync(join(bin, "gbrain"), "#!/bin/sh\necho gbrain\n");
    chmodSync(join(bin, "gbrain"), 0o755);
    expect(findGbrainCliOnPath(ctx)).toBeNull();
    expect(findGbrainOnPath(ctx)).toBe(join(bin, "gbrain"));
    const steps = planGbrainInstall(ctx, { installMissing: true }, "bun", false);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ id: "gbrain-install", kind: "manual" });
    expect(steps[0]!.detail).toContain("two gbrain copies on one data folder");
    expect(steps[0]!.command).toContain("paths.gbrainCli");
  });

  unixTest("nothing on PATH keeps the install step; an isolated test home never reads the real PATH", () => {
    const { ctx, bin, root } = realRunWithPath();
    const steps = planGbrainInstall(ctx, { installMissing: true }, "bun", false);
    expect(steps[0]).toMatchObject({ id: "gbrain-install", kind: "run" });
    const cli = cloneWithCli(root);
    writeFileSync(join(bin, "gbrain"), `#!/bin/sh\nexec bun "${cli}" "$@"\n`);
    expect(findGbrainCli({ ...ctx, isolated: true })).toBeNull();
  });
});

describe("a linked gbrain folder is the user's own source", () => {
  unixTest("locateGbrainPackage returns a real bun global folder but not a link onto a clone", () => {
    const root = mkdtempSync(join(tmpdir(), "gbrain-dock-link-"));
    const ctx = makeCtx({ home: join(root, "home") });
    const nodeModules = join(ctx.home, ".bun", "install", "global", "node_modules");
    mkdirSync(nodeModules, { recursive: true });
    cloneWithCli(root);
    symlinkSync(join(root, "clone"), join(nodeModules, "gbrain"));
    expect(findGbrainCli(ctx)).toBe(join(nodeModules, "gbrain", "src", "cli.ts"));
    expect(locateGbrainPackage(ctx)).toBeNull();

    const realRoot = mkdtempSync(join(tmpdir(), "gbrain-dock-global-"));
    const realCtx = makeCtx({ home: join(realRoot, "home") });
    mkdirSync(join(realCtx.home, ".bun", "install", "global", "node_modules", "gbrain", "src"), { recursive: true });
    writeFileSync(join(realCtx.home, ".bun", "install", "global", "node_modules", "gbrain", "src", "cli.ts"), "// gbrain cli");
    expect(locateGbrainPackage(realCtx)).not.toBeNull();
  });
});
