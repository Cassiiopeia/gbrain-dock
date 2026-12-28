// Wrap a built gbrain-dock.exe in the Windows package (msi), plus its .sha256. Windows only: WiX uses the Windows Installer itself.
//   bun scripts/build-msi.ts <x.y.z> [--exe dist/gbrain-dock.exe] [--out dist/GBrain-Dock-x.y.z-windows-x64.msi]
// Needs the `wix` command: dotnet tool install --global wix --version 5.0.2
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { BRAND_PNG_BASE64, brandPng } from "../src/core/brand-icon.ts";
import { DISPLAY_NAME, GITHUB_REPO, PRODUCT_NAME, PUBLISHER, SHORT_DESCRIPTION, exeName } from "../src/core/product.ts";

const root = join(import.meta.dir, "..");
const version = process.argv[2] ?? "";
const option = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(name);
  return resolve(at > 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback);
};
// Windows Installer compares three numbers and allows no more than 255.255.65535.
const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
if (!parts || parts[0]! > 255 || parts[1]! > 255 || parts[2]! > 65535) throw new Error(`not a version Windows Installer accepts: "${version}"`);
const exe = option("--exe", join(root, "dist", exeName("win32")));
const out = option("--out", join(root, "dist", `${DISPLAY_NAME}-${version}-windows-x64.msi`));
if (!existsSync(exe)) throw new Error(`${exe} is missing: run scripts/build.ts first`);

/** An .ico file that holds the brand pictures as they are (png entries). */
function brandIco(): Buffer {
  const sizes = Object.keys(BRAND_PNG_BASE64).map(Number);
  const pictures = sizes.map((size) => brandPng(size));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, i) => {
    const entry = 6 + 16 * i;
    // 256 is written as 0: the field is one byte.
    header.writeUInt8(size % 256, entry);
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(pictures[i]!.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += pictures[i]!.length;
  });
  return Buffer.concat([header, ...pictures]);
}

const work = mkdtempSync(join(tmpdir(), `${PRODUCT_NAME}-msi-`));
try {
  const iconFile = join(work, "product.ico");
  writeFileSync(iconFile, brandIco());
  const values: Record<string, string> = {
    DisplayName: DISPLAY_NAME,
    ProductName: PRODUCT_NAME,
    Publisher: PUBLISHER,
    Description: SHORT_DESCRIPTION,
    HelpUrl: `https://github.com/${GITHUB_REPO}`,
    Version: version,
    IconFile: iconFile,
    ExeFile: exe,
    ExeName: exeName("win32"),
  };
  const defines = Object.entries(values).flatMap(([name, value]) => ["-d", `${name}=${value}`]);
  const source = join(root, "packaging", "windows", "gbrain-dock.wxs");
  const wix = Bun.spawn(["wix", "build", source, "-arch", "x64", ...defines, "-intermediatefolder", work, "-pdbtype", "none", "-o", out], { stdout: "inherit", stderr: "inherit" });
  if ((await wix.exited) !== 0) throw new Error("wix build failed");
} finally {
  rmSync(work, { recursive: true, force: true });
}
const sha256 = createHash("sha256").update(readFileSync(out)).digest("hex");
writeFileSync(`${out}.sha256`, `${sha256}  ${basename(out)}\n`);
console.log(JSON.stringify({ version, out, sha256 }));
