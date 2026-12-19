// Scan start folders never include engine data, the state folder or hidden tool folders.

import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { defaultDiscoverConfig } from "../src/core/discover-defaults.ts";
import { internalFolderKind, isInternalFolder } from "../src/core/internal-folders.ts";
import { planRoots } from "../src/maintenance/doc-discover-roots.ts";
import { envPlatform } from "../src/maintenance/doc-discover-platform.ts";
import { tempCtx } from "./engine-helpers.ts";

describe("internal folders", () => {
  test("kinds: engine data, state folder, hidden tool folder; the default <home>/gbrain is ordinary", () => {
    const ctx = tempCtx();
    expect(internalFolderKind(ctx, join(ctx.home, ".gbrain", "brain"))).toBe("engine-data");
    expect(internalFolderKind(ctx, join(ctx.home, ".gbrain-dock", "logs"))).toBe("app-state");
    expect(internalFolderKind(ctx, join(ctx.home, ".pi", "notes"))).toBe("tool-folder");
    expect(internalFolderKind(ctx, join(ctx.home, "gbrain"))).toBeNull();
    expect(internalFolderKind(ctx, join(ctx.home, "Documents", ".hidden-but-nested"))).toBeNull();
  });

  test("an extra scan root inside a hidden tool folder is dropped, an ordinary one stays", async () => {
    const ctx = tempCtx();
    const hidden = join(ctx.home, ".claude");
    const ordinary = join(ctx.home, "notes");
    mkdirSync(hidden, { recursive: true });
    mkdirSync(ordinary, { recursive: true });
    const config = { ...defaultDiscoverConfig(), extraRoots: [hidden, ordinary] };
    const plan = await planRoots(envPlatform({}, ctx.home), config, (path) => isInternalFolder(ctx, path));
    const priority = plan.priority.map((path) => path.replace(/\\/g, "/").toLowerCase());
    expect(priority).toContain(ordinary.replace(/\\/g, "/").toLowerCase());
    expect(priority.some((path) => path.includes("/.claude"))).toBe(false);
  });
});
