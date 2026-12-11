// Download the bun runtime `bun build --compile` embeds from an npm registry (bun itself only uses registry.npmjs.org,
// which a closed network may block), verify its npm integrity and print the path for GBRAIN_DOCK_COMPILE_EXECUTABLE.
// Env: BUN_RUNTIME_VERSION (default: running bun), BUN_RUNTIME_REGISTRY (default: BUN_CONFIG_REGISTRY or registry.npmjs.org),
//      BUN_RUNTIME_PACKAGE (default: bun-windows-x64).
// Plain fetch on purpose: a build-time script with no gbrain-dock config, CA file or update token, unlike core/feed.ts.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_NPM_REGISTRY } from "../src/core/endpoints.ts";

const version = process.env.BUN_RUNTIME_VERSION || Bun.version;
const registry = (process.env.BUN_RUNTIME_REGISTRY || process.env.BUN_CONFIG_REGISTRY || PUBLIC_NPM_REGISTRY).replace(/\/+$/, "");
const pkg = process.env.BUN_RUNTIME_PACKAGE || "bun-windows-x64";
const dir = join(import.meta.dir, "..", ".cache", `${pkg}-${version}`);
const exe = join(dir, "package", "bin", pkg.startsWith("bun-windows") ? "bun.exe" : "bun");

/** GET with a per-attempt timeout and up to three attempts: a slow or flaky mirror gets more than one chance. */
async function get(url: string): Promise<Response> {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (response.status < 500) return response;
      last = new Error(`registry answered ${response.status} for ${url}`);
    } catch (e) {
      last = e;
    }
    await Bun.sleep(attempt * 2000);
  }
  throw last;
}

if (!existsSync(exe)) {
  const meta = await get(`${registry}/@oven%2f${pkg}/${version}`);
  if (!meta.ok) throw new Error(`registry answered ${meta.status} for @oven/${pkg}@${version}`);
  const dist = ((await meta.json()) as { dist: { tarball: string; integrity: string } }).dist;
  const tarballUrl = `${registry}/@oven/${pkg}/-/${pkg}-${version}.tgz`;
  const tarball = await get(tarballUrl);
  if (!tarball.ok) throw new Error(`registry answered ${tarball.status} for ${tarballUrl}`);
  const bytes = new Uint8Array(await tarball.arrayBuffer());
  const [algorithm, expected] = dist.integrity.split("-");
  const actual = createHash(algorithm).update(bytes).digest("base64");
  if (actual !== expected) throw new Error(`integrity mismatch for ${tarballUrl}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tgz = join(dir, "runtime.tgz");
  writeFileSync(tgz, bytes);
  const tar = Bun.spawn(["tar", "-xzf", "runtime.tgz"], { cwd: dir, stdout: "inherit", stderr: "inherit" });
  if ((await tar.exited) !== 0) throw new Error("tar failed");
  rmSync(tgz, { force: true });
  if (!existsSync(exe)) throw new Error(`runtime not found in the package: ${exe}`);
}
console.log(exe);
