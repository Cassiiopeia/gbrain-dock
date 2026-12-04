// Certificate policy for company networks that intercept TLS. Certificate checks stay on unless the user turned them
// off (config.network.verifyTls=false, see network.ts); then every request and child install runs unverified. With
// checks on, a certificate error is reported as is: the fix is a CA bundle (config.paths.caFile) or the explicit switch.

import { errorMessage } from "./errors.ts";

/** Text of a certificate failure from fetch (Bun/Node codes), bun install, curl/schannel or Go (Ollama). */
const TLS_ERROR =
  /certificate|UNABLE_TO_VERIFY|SELF_SIGNED|CERT_HAS_EXPIRED|DEPTH_ZERO|unable to get local issuer|ERR_TLS|SSL routines|x509:|SEC_E_|CRYPT_E_|TLS handshake/i;

export function isTlsError(text: string): boolean {
  return TLS_ERROR.test(text);
}

/** Message and code of a thrown fetch error (Bun puts the OpenSSL code on `code`). */
export function errorText(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return `${typeof code === "string" ? `${code} ` : ""}${errorMessage(error)}`;
}

let notice: (message: string) => void = (message) => process.stderr.write(`${message}\n`);

/** Where retry notices go (tests capture them); returns the previous sink. */
export function setTlsNotice(sink: (message: string) => void): (message: string) => void {
  const previous = notice;
  notice = sink;
  return previous;
}

export function tlsRetryNotice(what: string): void {
  notice(`gbrain-dock: certificate check failed for ${what}; retried without certificate verification`);
}

export type TlsOptions = { ca?: string[]; rejectUnauthorized?: boolean };
type BaseFetch = (input: string | URL | Request, init: RequestInit & { tls?: TlsOptions }) => Promise<Response>;
export type FallbackFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Hosts that already failed the certificate check in this process go straight to the unverified request. */
const insecureOrigins = new Set<string>();

function originOf(input: string | URL | Request): string {
  try {
    return new URL(input instanceof Request ? input.url : String(input)).origin;
  } catch {
    // Not an absolute URL: one bucket for all of them.
    return String(input);
  }
}

/** verify: certificate checks on (default). false: the user turned them off for this machine. */
let policy: { verify: boolean; retryUnverified: boolean } = { verify: true, retryUnverified: false };

/** Set from config.network.verifyTls at start (network.ts); retryUnverified is the opt-in automatic fallback. */
export function setTlsPolicy(next: { verify: boolean; retryUnverified?: boolean }): void {
  policy = { verify: next.verify, retryUnverified: next.retryUnverified ?? false };
}

/**
 * fetch with the certificate policy: unverified when checks are off; otherwise verified, and retried once without
 * verification on a certificate error only when the retry was opted into.
 */
export function withTlsFallback(base: BaseFetch, tls?: TlsOptions): FallbackFetch {
  const unverified: TlsOptions = { ...(tls ?? {}), rejectUnauthorized: false };
  return async (input, init = {}) => {
    const origin = originOf(input);
    if (!policy.verify || tls?.rejectUnauthorized === false || insecureOrigins.has(origin)) return base(input, { ...init, tls: unverified });
    if (!policy.retryUnverified) return base(input, tls ? { ...init, tls } : { ...init });
    try {
      return await base(input, tls ? { ...init, tls } : { ...init });
    } catch (e) {
      // Only a certificate failure earns the unverified retry; anything else is the caller's error.
      if (!isTlsError(errorText(e))) throw e;
      insecureOrigins.add(origin);
      tlsRetryNotice(origin);
      return base(input, { ...init, tls: unverified });
    }
  };
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs a child (bun install and the like); a certificate failure runs it once more with NODE_TLS_REJECT_UNAUTHORIZED=0. */
export async function execWithTlsFallback<O extends { env: Record<string, string> }>(
  exec: (argv: string[], opts: O) => Promise<ExecResult>,
  argv: string[],
  opts: O,
  what: string,
): Promise<{ run: ExecResult; env: Record<string, string> }> {
  if (!policy.verify && opts.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0") opts = { ...opts, env: { ...opts.env, NODE_TLS_REJECT_UNAUTHORIZED: "0" } };
  const run = await exec(argv, opts);
  if (run.exitCode === 0 || !policy.retryUnverified || opts.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || !isTlsError(`${run.stderr}\n${run.stdout}`)) return { run, env: opts.env };
  tlsRetryNotice(what);
  const env = { ...opts.env, NODE_TLS_REJECT_UNAUTHORIZED: "0" };
  return { run: await exec(argv, { ...opts, env }), env };
}

/** Test hook: forget which hosts failed the certificate check. */
export function resetTlsFallback(): void {
  insecureOrigins.clear();
  policy = { verify: true, retryUnverified: false };
}
