// assets/ui is plain JavaScript that no build step reads: a name used without its import only fails on screen, when
// that code runs. tsc reads it (tsconfig.ui.json); only unknown names, missing exports and missing modules fail here.

import { join } from "node:path";

/** Cannot find name (2304, 2552, 2580, 2591, 18004), no such export (2305, 2614), no such module (2307). */
const UNKNOWN_NAME = /error TS(?:2304|2552|2580|2591|18004|2305|2614|2307):/;

const root = join(import.meta.dir, "..");
const run = Bun.spawnSync([process.execPath, "x", "tsc", "-p", "tsconfig.ui.json", "--pretty", "false"], { cwd: root });
const output = `${run.stdout.toString()}${run.stderr.toString()}`;
const lines = output.split("\n");
const unknown = lines.filter((line) => UNKNOWN_NAME.test(line));
// An exit without any per-file error means tsc itself did not check (bad option, missing package).
const didCheck = run.exitCode === 0 || lines.some((line) => line.startsWith("assets/ui/"));

if (unknown.length || !didCheck) {
  console.error(didCheck ? `assets/ui uses names that do not exist:\n${unknown.join("\n")}` : `assets/ui was not checked:\n${output}`);
  process.exit(1);
}
