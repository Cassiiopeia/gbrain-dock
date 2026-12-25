// The one PostgreSQL build the private server runs on each system, and the pgvector files built for exactly that build.

import vectorSql from "../../assets/postgres/windows-x64/vector--1.0.0.sql" with { type: "file" };
import vectorControl from "../../assets/postgres/windows-x64/vector.control" with { type: "file" };
import vectorDll from "../../assets/postgres/windows-x64/vector.dll" with { type: "file" };
import vectorLicense from "../../assets/postgres/windows-x64/pgvector-LICENSE.txt" with { type: "file" };

const ZIPS = {
  win32: { zipName: "postgresql-17.12-4-windows-x64-binaries.zip", zipBytes: 386_261_230, zipSha256: "a8cc32b7b87f849fe02f53a07a08f5f3fea1941bd607d347f1454e0502806a08" },
  /** Universal (arm64 and x86_64), notarized by EDB; EDB publishes no checksum, this is the one of the file read */
  darwin: { zipName: "postgresql-17.12-2-osx-binaries.zip", zipBytes: 448_842_681, zipSha256: "4b7e66ece32a349efc2bb3f72d0596694486f4fea779520665091b4a45b1f034" },
} as const;

export const PGVECTOR_VERSION = "1.0.0";
/** Where the screens offer Dock's own server. On Windows the program exists for x64 only. */
export const isPrivateServerOffered = (platform: string = process.platform, arch: string = process.arch) => platform === "darwin" || (platform === "win32" && arch === "x64");
export const POSTGRES = { version: "17.12", major: "17", ...ZIPS[process.platform === "darwin" ? "darwin" : "win32"] } as const;
export const ZIP_PARTS_MACOS = ["pgsql/bin/*", "pgsql/lib/*", "pgsql/share/*", "pgsql/server_license.txt", "pgsql/commandlinetools_3rd_party_licenses.txt"];

/** Built by .github/workflows/pgvector-windows.yml; `target` is relative to the program folder. */
export const PGVECTOR_FILES = [
  { source: vectorDll, target: ["lib", "vector.dll"], sha256: "a145f0834abf5474ae9bfa06945422ee41ed04d5f797839db97bdf06093873eb" },
  { source: vectorControl, target: ["share", "extension", "vector.control"], sha256: "a62a3e5f3067f2bb5cc0c2b9fde03ccc9c5675ed22c1b1d9e4b79a9d7ffb0371" },
  { source: vectorSql, target: ["share", "extension", "vector--1.0.0.sql"], sha256: "d30fae09182afdbe3c6c8326e1c1eb04c5e0754255cca384971244ecd34e8746" },
  { source: vectorLicense, target: ["pgvector-LICENSE.txt"], sha256: "6bba9ebeb73e27477463b05e5ef1bf303bccbddb3db9bbc95905d351604d6a87" },
] as const;

/** The only parts of the zip that are unpacked (the whole zip is about 1 GB, most of it pgAdmin). */
export const ZIP_PARTS = ["pgsql/bin", "pgsql/lib", "pgsql/share", "pgsql/server_license.txt", "pgsql/commandlinetools_3rd_party_licenses.txt"];

const KEPT_PROGRAMS = new Set(
  ["postgres", "initdb", "pg_ctl", "psql", "pg_dump", "pg_restore", "pg_dumpall", "pg_controldata", "pg_isready", "pg_upgrade", "pg_resetwal", "pg_amcheck", "createdb", "dropdb"].map((name) => `${name}.exe`),
);
const UNUSED_BIN = /^(wx|testplug|libecpg|libpgtypes)/i;
const UNUSED_LIB = /(\.lib$)|^(plperl|plpython|pltcl|bool_plperl|hstore_pl|jsonb_pl|ltree_plpython|pldbg|plugin_debugger|system_stats)/i;

/** Whether an unpacked file of bin/ or lib/ is something the server can do without. */
export function isUnused(folder: "bin" | "lib", name: string): boolean {
  if (folder === "lib") return UNUSED_LIB.test(name) || name === "pkgconfig";
  return name.toLowerCase().endsWith(".exe") ? !KEPT_PROGRAMS.has(name.toLowerCase()) : UNUSED_BIN.test(name);
}

/** Room asked for before the download: the zip, the unpacked program, a new database and its write-ahead log. */
export const NEEDED_BYTES = POSTGRES.zipBytes + 600 * 1024 * 1024;
