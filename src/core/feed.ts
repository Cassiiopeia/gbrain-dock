// Release feed access for self-update: latest.json lookup and HTTPS GET with the optional company CA and update token.

import { m } from "./i18n.ts";
import { createHash } from "node:crypto";
import { rootCertificates } from "node:tls";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { readText } from "./fsutil.ts";
import { getSecret } from "./secrets.ts";
import { isSemver } from "./semver.ts";
import { VERSION } from "../version.ts";
import { errorMessage } from "./errors.ts";
import { DEFAULT_UPDATE_SOURCE } from "./endpoints.ts";
import { withTlsFallback } from "./tls.ts";

export { DEFAULT_UPDATE_SOURCE };

export interface ReleaseFeed {
  version: string;
  url: string;
  sha256: string;
  channel: string;
  publishedAt: string;
  /** Other platforms' downloads, keyed "<process.platform>-<process.arch>" (win32-x64, darwin-arm64, darwin-x64); the top-level url is the Windows exe. */
  platforms: Record<string, FeedAsset>;
  /** Release signature of the top-level file (update-signature.ts). */
  signature?: string;
}

export interface FeedAsset {
  url: string;
  sha256: string;
  signature?: string;
}

/** Given only by code (tests with their own keys and a local feed): no flag, config value or request reaches it. */
export interface UpdateTrust {
  keys?: readonly string[];
  isHttpAllowed?: boolean;
}

function assertHttps(url: string, isHttpAllowed: boolean | undefined): void {
  if (/^https:\/\//i.test(url) || (isHttpAllowed && /^http:\/\//i.test(url))) return;
  throw new DockError("bad_source", m("update.error.badSource", { url }), "gbrain-dock config --set update.source=<https url> --apply");
}

export function feedUrl(ctx: Ctx, opts: { source?: string; trust?: UpdateTrust } = {}): string {
  const source = (opts.source ?? ctx.config.update.source ?? DEFAULT_UPDATE_SOURCE).trim();
  assertHttps(source, opts.trust?.isHttpAllowed);
  // A base URL (a package version folder) gets latest.json appended.
  return /\.json(\?.*)?$/i.test(source) ? source : `${source.replace(/\/+$/, "")}/latest.json`;
}

export interface FetchSetup {
  tls?: { ca?: string[]; rejectUnauthorized?: boolean };
  token: string | null;
  tokenOrigin: string;
  isHttpAllowed?: boolean;
}

/** TLS options of own downloads: the extra CA (config.paths.caFile) and the verify switches. */
export function tlsSetup(ctx: Ctx): FetchSetup["tls"] {
  let tls: FetchSetup["tls"];
  const caFile = ctx.config.paths.caFile;
  if (caFile) {
    const pem = readText(caFile);
    if (pem === null) throw new DockError("ca_file_unreadable", m("setup.error.caFileUnreadable", { file: caFile }), "gbrain-dock config --set paths.caFile=<pem file> --apply");
    // The extra CA adds to the built-in roots; it does not replace them.
    tls = { ca: [...rootCertificates, pem] };
  }
  if (ctx.config.update.verifyTls === false || ctx.config.network.verifyTls === false) tls = { ...(tls ?? {}), rejectUnauthorized: false };
  return tls;
}

export async function fetchSetup(ctx: Ctx, feed: string, trust?: UpdateTrust): Promise<FetchSetup> {
  const tls = tlsSetup(ctx);
  // No readable token: the feed is fetched anonymously (it is public by default).
  const token = await getSecret(ctx, "update-token").catch(() => null);
  return { tls, token: token || null, tokenOrigin: new URL(feed).origin, isHttpAllowed: trust?.isHttpAllowed };
}

/** GET with manual redirects, https on every hop; the token header goes only to the feed's own origin. */
export async function httpGet(url: string, setup: FetchSetup, timeoutMs: number): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    assertHttps(current, setup.isHttpAllowed);
    const headers: Record<string, string> = { "User-Agent": `gbrain-dock/${VERSION}` };
    if (setup.token && new URL(current).origin === setup.tokenOrigin) headers.Authorization = `Bearer ${setup.token}`;
    const init: RequestInit = { headers, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) };
    let response: Response;
    try {
      response = await withTlsFallback(fetch, setup.tls)(current, init);
    } catch (e) {
      // fetch rejects only before an HTTP answer (DNS, connect, TLS, timeout), so every case is "unreachable".
      throw new DockError(
        "feed_unreachable",
        m("update.error.unreachable", { url: new URL(current).origin, error: errorMessage(e) }),
        "check the network; behind TLS interception set config.paths.caFile to the network's CA (PEM)",
      );
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      current = new URL(response.headers.get("location")!, current).toString();
      continue;
    }
    return response;
  }
  throw new DockError("feed_unreachable", m("update.error.redirects", { url }));
}

/** The valid entries of the optional platforms table; an entry without an http(s) url or a sha256 is ignored. */
function parsePlatforms(value: unknown): ReleaseFeed["platforms"] {
  const out: ReleaseFeed["platforms"] = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const item = entry as { url?: unknown; sha256?: unknown; signature?: unknown } | null;
    if (typeof item?.url === "string" && /^https?:\/\//i.test(item.url) && typeof item.sha256 === "string" && /^[0-9a-f]{64}$/i.test(item.sha256)) out[key] = { url: item.url, sha256: item.sha256.toLowerCase(), ...(typeof item.signature === "string" ? { signature: item.signature } : {}) };
  }
  return out;
}

export function validateFeed(value: unknown): ReleaseFeed {
  const feed = value as Record<string, unknown> | null;
  const bad = (why: string) => new DockError("feed_invalid", m("update.error.feedInvalid", { why }));
  if (!feed || typeof feed !== "object" || Array.isArray(feed)) throw bad("not a JSON object");
  for (const key of ["version", "url", "sha256"]) if (typeof feed[key] !== "string" || !(feed[key] as string)) throw bad(`missing ${key}`);
  const version = (feed.version as string).replace(/^v/, "");
  if (!isSemver(version)) throw bad(`version is not semver: ${feed.version}`);
  if (!/^[0-9a-f]{64}$/i.test(feed.sha256 as string)) throw bad("sha256 is not 64 hex characters");
  if (!/^https?:\/\//i.test(feed.url as string)) throw bad("url is not http(s)");
  return {
    version,
    url: feed.url as string,
    sha256: (feed.sha256 as string).toLowerCase(),
    channel: typeof feed.channel === "string" ? feed.channel : "stable",
    publishedAt: typeof feed.publishedAt === "string" ? feed.publishedAt : "",
    platforms: parsePlatforms(feed.platforms),
    ...(typeof feed.signature === "string" ? { signature: feed.signature } : {}),
  };
}

export async function fetchFeed(ctx: Ctx, opts: { source?: string; timeoutMs?: number; trust?: UpdateTrust } = {}): Promise<{ url: string; feed: ReleaseFeed }> {
  const url = feedUrl(ctx, opts);
  const setup = await fetchSetup(ctx, url, opts.trust);
  const response = await httpGet(url, setup, opts.timeoutMs ?? 15000);
  if (!response.ok) {
    throw new DockError(
      "feed_unreachable",
      m("setup.error.downloadFailed", { url, status: response.status }),
      response.status === 401 || response.status === 403 || response.status === 404
        ? "no release published yet, or the project is not public (store a read token as secret update-token)"
        : undefined,
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Any parse failure means the same thing to the user: the feed is not JSON.
    throw new DockError("feed_invalid", m("update.error.feedNotJson"));
  }
  return { url, feed: validateFeed(body) };
}

export async function fileSha256Stream(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}
