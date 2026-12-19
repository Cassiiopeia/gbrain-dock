// Build dist/gbrain-dock.exe (bun --compile): version injected, brand icon, file properties, GUI subsystem; plus dist/gbrain-dock.exe.sha256.
//   GBRAIN_DOCK_VERSION              version to inject (default: package.json version)
//   GBRAIN_DOCK_TARGET               compile target (default: bun-windows-x64)
//   GBRAIN_DOCK_COMPILE_EXECUTABLE   windows bun runtime to embed instead of the host's or a downloaded one
//   GBRAIN_DOCK_OUTFILE              output path (default: dist/gbrain-dock.exe on Windows targets, dist/gbrain-dock otherwise)
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CLI_NAME, COPYRIGHT, DISPLAY_NAME, PUBLISHER, SHORT_DESCRIPTION, exeName } from "../src/core/product.ts";
import { setExeIcon } from "./set-exe-icon.ts";
import { setExeProperties } from "./set-exe-properties.ts";

const root = join(import.meta.dir, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
const version = (process.env.GBRAIN_DOCK_VERSION || pkg.version).replace(/^v/, "");
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`not a semver version: ${version}`);
const target = process.env.GBRAIN_DOCK_TARGET || "bun-windows-x64";
const outfile = process.env.GBRAIN_DOCK_OUTFILE ? resolve(process.env.GBRAIN_DOCK_OUTFILE) : join(root, "dist", exeName(target.startsWith("bun-windows") ? "win32" : "darwin"));

const args = [
  "build",
  join(root, "src", "cli.ts"),
  "--compile",
  `--target=${target}`,
  "--define",
  `GBRAIN_DOCK_BUILD_VERSION=${JSON.stringify(version)}`,
  // gbrain-dock runs in arbitrary folders: never pick up a bunfig.toml or .env from there.
  "--no-compile-autoload-bunfig",
  "--no-compile-autoload-dotenv",
  "--outfile",
  outfile,
];

/** The windows bun runtime that --compile embeds: the override, this bun on a Windows x64 host, else the npm package. */
async function windowsRuntime(): Promise<string> {
  if (process.env.GBRAIN_DOCK_COMPILE_EXECUTABLE) return resolve(process.env.GBRAIN_DOCK_COMPILE_EXECUTABLE);
  if (process.platform === "win32" && process.arch === "x64") return process.execPath;
  const fetched = Bun.spawn([process.execPath, join(root, "scripts", "fetch-bun-runtime.ts")], { stdout: "pipe", stderr: "inherit", cwd: root, env: { ...process.env, BUN_RUNTIME_PACKAGE: "bun-windows-x64" } });
  const out = await new Response(fetched.stdout).text();
  if ((await fetched.exited) !== 0) throw new Error("could not fetch the windows bun runtime (see scripts/fetch-bun-runtime.ts)");
  return out.trim().split(/\r?\n/).pop()!;
}

mkdirSync(dirname(outfile), { recursive: true });
// The exe icon (Explorer, taskbar, Apps & features), the file properties (product, publisher, version) and the GUI subsystem
// (no console window from a double-click or a shortcut). bun appends the program to the runtime exe behind its resources,
// so all of it goes into a copy of the runtime first; a finished exe cannot be edited.
const brandedRuntime = join(dirname(outfile), `${CLI_NAME}-runtime.exe`);
const windows = target.startsWith("bun-windows");
if (windows) {
  copyFileSync(await windowsRuntime(), brandedRuntime);
  const freeResourceBytes = setExeIcon(brandedRuntime);
  setExeProperties(
    brandedRuntime,
    { productName: DISPLAY_NAME, companyName: PUBLISHER, description: SHORT_DESCRIPTION, internalName: CLI_NAME, originalFilename: exeName("win32"), copyright: COPYRIGHT, version },
    freeResourceBytes,
  );
  args.push(`--compile-executable-path=${brandedRuntime}`);
} else if (process.env.GBRAIN_DOCK_COMPILE_EXECUTABLE) {
  args.push(`--compile-executable-path=${process.env.GBRAIN_DOCK_COMPILE_EXECUTABLE}`);
}
const build = Bun.spawn([process.execPath, ...args], { stdout: "inherit", stderr: "inherit", cwd: root });
const code = await build.exited;
rmSync(brandedRuntime, { force: true });
if (code !== 0) process.exit(1);

// A String.raw template in the bundle keeps unicode escapes as text (bun writes non-ASCII that way): a PowerShell
// script there would show escapes instead of Korean (the tray menu bug up to 0.4.2). Fail the build if the exe has one.
const escapePattern = new RegExp(String.fromCharCode(92) + "u[0-9a-fA-F]{4}");
const leaked = [...readFileSync(outfile, "latin1").matchAll(/String\.raw`([^`]*)`/g)].filter((match) => match[1].includes("[Console]::") && escapePattern.test(match[1]));
if (leaked.length > 0) throw new Error(`a PowerShell String.raw script in ${outfile} carries unicode escapes: ${leaked[0][1].slice(0, 120)}`);

const hash = createHash("sha256");
for await (const chunk of Bun.file(outfile).stream()) hash.update(chunk);
const hex = hash.digest("hex");
writeFileSync(`${outfile}.sha256`, `${hex}  ${basename(outfile)}\n`);
console.log(JSON.stringify({ version, target, outfile, sha256: hex, icon: windows ? "brand" : "none", subsystem: windows ? "gui" : "none" }));
