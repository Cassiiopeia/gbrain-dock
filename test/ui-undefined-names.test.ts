// The web UI is plain JavaScript: a name that is not defined only fails when a screen draws it.
import { expect, test } from "bun:test";
import { join } from "node:path";

/** "Cannot find name" (2304, 2552) and use before declaration or assignment (2448, 2454). */
const UNDEFINED_NAME = /error TS(2304|2552|2448|2454):/;

test("every name a web UI script uses is defined", () => {
  const root = join(import.meta.dir, "..");
  const files = [...new Bun.Glob("assets/ui/**/*.js").scanSync(root)];
  const options = ["--ignoreConfig", "--allowJs", "--checkJs", "--noEmit", "--strict", "false", "--skipLibCheck", "--target", "es2022", "--module", "esnext", "--moduleResolution", "bundler", "--lib", "es2022,dom,dom.iterable"];
  const run = Bun.spawnSync([process.execPath, join(root, "node_modules", "typescript", "bin", "tsc"), ...options, ...files], { cwd: root });
  const output = run.stdout.toString();
  // Guards against a check that did not run at all.
  expect(output).toContain("error TS");
  expect(output.split("\n").filter((line) => UNDEFINED_NAME.test(line))).toEqual([]);
}, 120_000);
