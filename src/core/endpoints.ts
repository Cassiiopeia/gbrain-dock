// Default endpoints and builders for gbrain-dock's own loopback URLs. Every hardcoded outside URL lives here; each one can be
// overridden in config.json (update.source, ollama.releaseUrl, network.npmRegistry, ai.baseUrl).

import { ENGINE_API_PREFIX } from "./contract.ts";
import { GITHUB_REPO } from "./product.ts";

/** latest.json attached to the newest GitHub Release of this project. */
export const DEFAULT_UPDATE_SOURCE = `https://github.com/${GITHUB_REPO}/releases/latest/download/latest.json`;
/** Release page shown when an update cannot be applied in place (macOS: an app that cannot replace itself). */
export const RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases/latest`;
/** Public npm registry (gbrain's dependencies); config.network.npmRegistry replaces it, e.g. with a company mirror. */
export const PUBLIC_NPM_REGISTRY = "https://registry.npmjs.org";
/** Where gbrain itself is downloaded from, unless gbrain.installSource names another place. */
export const GBRAIN_SOURCE_HOST = "https://github.com";
export const OLLAMA_DEFAULT_PORT = 11434;
/** PostgreSQL for the private server, from EDB; its SHA-256 is pinned in src/database/private-server-release.ts. */
export const PRIVATE_POSTGRES_URL =
  process.platform === "darwin"
    ? "https://get.enterprisedb.com/postgresql/postgresql-17.12-2-osx-binaries.zip"
    : "https://get.enterprisedb.com/postgresql/postgresql-17.12-4-windows-x64-binaries.zip";
/** Microsoft's page for the Visual C++ runtime the PostgreSQL programs need. */
export const VC_RUNTIME_PAGE = "https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist";

/** Official Ollama download for this platform (config.ollama.releaseUrl may point at a mirror instead). */
export function ollamaReleaseUrl(platform: string = process.platform): string {
  const base = "https://github.com/ollama/ollama/releases/latest/download";
  if (platform === "darwin") return `${base}/ollama-darwin.tgz`;
  if (platform === "linux") return `${base}/ollama-linux-${process.arch === "arm64" ? "arm64" : "amd64"}.tgz`;
  return `${base}/ollama-windows-amd64.zip`;
}

/** gbrain-dock binds and calls itself only on this host. */
export const LOOPBACK_HOST = "127.0.0.1";

/** http://127.0.0.1:<port><path>; path starts with "/" or is empty. */
export function localUrl(port: number, path = ""): string {
  return `http://${LOOPBACK_HOST}:${port}${path}`;
}

/** MCP endpoint of the gbrain HTTP server. */
export function mcpUrlFor(port: number): string {
  return localUrl(port, "/mcp");
}

/** Engine API base of `gbrain-dock serve`. */
export function engineApiUrl(uiPort: number): string {
  return localUrl(uiPort, ENGINE_API_PREFIX);
}

/** Web UI page, optionally opening a view by hash (e.g. "onboarding"). */
export function uiUrl(uiPort: number, hash = ""): string {
  return localUrl(uiPort, `/${hash ? `#${hash}` : ""}`);
}

export const OLLAMA_DEFAULT_URL = localUrl(OLLAMA_DEFAULT_PORT);
