// Company-network settings in one place: HTTP(S) proxy, an extra CA bundle, turning certificate checks off, and the
// npm registry used to install gbrain. They reach gbrain-dock's own fetch calls (netFetch) and every child process (networkEnv).

import { readFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import type { AppConfig } from "./config.ts";
import { setTlsPolicy } from "./tls.ts";

export type NetFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** TLS options for Bun's fetch: the extra CA adds to the built-in roots; verifyTls=false skips the check. */
export function tlsOptions(config: AppConfig): { ca?: string[]; rejectUnauthorized?: boolean } | undefined {
  let tls: { ca?: string[]; rejectUnauthorized?: boolean } | undefined;
  const caFile = config.paths.caFile;
  if (caFile) {
    try {
      tls = { ca: [...rootCertificates, readFileSync(caFile, "utf8")] };
    } catch {
      // An unreadable CA file is reported by doctor; requests go on with the built-in roots.
      tls = undefined;
    }
  }
  if (config.network.verifyTls === false) tls = { ...(tls ?? {}), rejectUnauthorized: false };
  return tls;
}

/** True when the host matches a NO_PROXY-style list (comma separated, leading dot or * for suffixes). */
export function bypassesProxy(host: string, noProxy: string | null): boolean {
  if (!noProxy) return false;
  const name = host.toLowerCase();
  return noProxy
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry === "*") return true;
      const suffix = entry.replace(/^\*?\./, "");
      return name === suffix || name.endsWith(`.${suffix}`);
    });
}

/** Loopback hosts never go through the proxy. */
export function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/** fetch with the configured proxy and TLS settings applied (Bun's fetch takes `proxy` and `tls` per request). */
export function netFetch(config: AppConfig, base: typeof fetch = fetch): NetFetch {
  const tls = tlsOptions(config);
  return (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const extra: Record<string, unknown> = {};
    if (tls) extra.tls = tls;
    const proxy = config.network.proxy;
    if (proxy && !isLoopback(url.hostname) && !bypassesProxy(url.hostname, config.network.noProxy)) extra.proxy = proxy;
    return base(input as string, { ...init, ...extra } as RequestInit);
  };
}

/** Environment for child processes (gbrain, bun install, Ollama, claude): proxy, CA bundle and the TLS switch. */
export function networkEnv(config: AppConfig): Record<string, string> {
  const env: Record<string, string> = {};
  const { proxy, noProxy, verifyTls, npmRegistry } = config.network;
  if (proxy) {
    env.HTTPS_PROXY = proxy;
    env.HTTP_PROXY = proxy;
    env.https_proxy = proxy;
    env.http_proxy = proxy;
  }
  const bypass = ["127.0.0.1", "localhost", "::1", ...(noProxy ? [noProxy] : [])].join(",");
  if (proxy || noProxy) {
    env.NO_PROXY = bypass;
    env.no_proxy = bypass;
  }
  if (config.paths.caFile) {
    env.NODE_EXTRA_CA_CERTS = config.paths.caFile;
    env.SSL_CERT_FILE = config.paths.caFile;
  }
  if (verifyTls === false) env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  if (npmRegistry) {
    env.BUN_CONFIG_REGISTRY = npmRegistry;
    env.NPM_CONFIG_REGISTRY = npmRegistry;
  }
  return env;
}

/** Applies the settings to this process: Bun's fetch reads the proxy variables, and tls.ts follows verifyTls. */
export function applyNetworkSettings(config: AppConfig, env: Record<string, string | undefined> = process.env): void {
  for (const [name, value] of Object.entries(networkEnv(config))) {
    // NODE_TLS_REJECT_UNAUTHORIZED in-process would silently cover every request; tls.ts handles it per request.
    if (name === "NODE_TLS_REJECT_UNAUTHORIZED" || name === "SSL_CERT_FILE") continue;
    env[name] = value;
  }
  setTlsPolicy({ verify: config.network.verifyTls !== false });
}
