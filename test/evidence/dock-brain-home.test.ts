// Dock's own brain stays Dock's when its folder is reached through a link (macOS: /tmp, Windows: a junction).

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../../src/core/context.ts";
import { isRepairable, isStillLocalBrain } from "../../src/onboarding/brain-repair-find.ts";
import { customBrainHome, dockBrainHome } from "../../src/onboarding/dock-brain-home.ts";

const root = mkdtempSync(join(tmpdir(), "gbrain-dock-link-"));
const links: string[] = [];
afterAll(() => {
  for (const link of links) unlinkSync(link);
  rmSync(root, { recursive: true, force: true });
});

/** A junction on Windows, which needs no rights there; the type is ignored elsewhere. */
function link(target: string, name: string): string {
  const path = join(root, name);
  symlinkSync(target, path, "junction");
  links.push(path);
  return path;
}

function writeBrain(home: string): string {
  mkdirSync(join(home, ".gbrain", "content", "notes"), { recursive: true });
  mkdirSync(join(home, ".gbrain", "brain.pglite"));
  writeFileSync(join(home, ".gbrain", "config.json"), JSON.stringify({ engine: "pglite" }));
  return home;
}

/** A home whose settings name `brainHome`, as Dock saved it when the brain was made. */
function homeOn(name: string, brainHome: (stateDir: string) => string) {
  const home = join(root, name);
  mkdirSync(home);
  const { stateDir } = makeCtx({ home });
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "config.json"), JSON.stringify({ paths: { gbrainHome: brainHome(stateDir) } }));
  return home;
}

test("the copied brain is Dock's own by its real path and through a link, whichever the settings hold", () => {
  const home = homeOn("own", (stateDir) => writeBrain(join(stateDir, "brain-home")));
  const linked = link(home, "own-link");
  for (const typed of [home, linked]) {
    const ctx = makeCtx({ home: typed });
    expect([isRepairable(ctx), isStillLocalBrain(ctx), customBrainHome(ctx)]).toEqual([true, true, "dock"]);
  }

  // Imported while started through the link, started by the real path now
  const real = makeCtx({ home });
  real.config.paths.gbrainHome = real.gbrainHome = dockBrainHome(makeCtx({ home: linked }));
  expect([isRepairable(real), isStillLocalBrain(real), customBrainHome(real)]).toEqual([true, true, "dock"]);
});

test("another folder stays another: elsewhere, another Dock's brain-home, and a brain-home that is a link to a person's brain", () => {
  const persons = writeBrain(join(root, "persons"));
  const other = homeOn("other", (stateDir) => writeBrain(join(stateDir, "brain-home")));
  const othersBrain = dockBrainHome(makeCtx({ home: other }));
  for (const [name, brainHome] of [["elsewhere", persons], ["second", othersBrain]] as const) {
    const home = homeOn(name, () => brainHome);
    for (const typed of [home, link(home, `${name}-link`)]) {
      const ctx = makeCtx({ home: typed });
      expect([isRepairable(ctx), isStillLocalBrain(ctx), customBrainHome(ctx)]).toEqual([false, false, "person"]);
    }
  }

  const ctx = makeCtx({ home: homeOn("leads-away", () => persons) });
  symlinkSync(persons, dockBrainHome(ctx), "junction");
  links.push(dockBrainHome(ctx));
  expect(customBrainHome(ctx)).toBe("person");
});
