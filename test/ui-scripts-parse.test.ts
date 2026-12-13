import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The browser is the first to load most view scripts: a parse error there blanks the whole UI.
const root = join(import.meta.dir, "..", "assets", "ui");
const scripts = [...new Bun.Glob("**/*.js").scanSync(root)].sort();
const transpiler = new Bun.Transpiler({ loader: "js" });

test.each(scripts)("%s parses", (script) => {
  expect(() => transpiler.transformSync(readFileSync(join(root, script), "utf8"))).not.toThrow();
});
