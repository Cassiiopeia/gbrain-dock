// How the web page starts a session: the page carries no token. Whoever opens it asks the running program for a
// one-time code with the token file only this user can read, and the page trades that code for the token.

import { randomBytes } from "node:crypto";
import { ENGINE_TOKEN_HEADER } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { localUrl, LOOPBACK_HOST } from "../core/endpoints.ts";
import { m } from "../core/i18n.ts";
import { readUiToken } from "../serve/runtime.ts";

export const SESSION_CODE_PATH = "/api/session/code";
export const SESSION_PATH = "/api/session";
/** How the code travels: after the view name in the fragment, which is never sent to a server. */
const CODE_MARK = "~k=";
const CODE_LIFE_MILLISECONDS = 60_000;
const ASK_TIMEOUT_MILLISECONDS = 3000;

/** Codes that live in memory only, each good once. */
export function createSessionCodes(now: () => number = Date.now) {
  const expiries = new Map<string, number>();
  const drop = () => {
    for (const [code, expiry] of expiries) if (expiry <= now()) expiries.delete(code);
  };
  return {
    issue(): string {
      drop();
      const code = randomBytes(32).toString("hex");
      expiries.set(code, now() + CODE_LIFE_MILLISECONDS);
      return code;
    },
    redeem(code: unknown): boolean {
      drop();
      return typeof code === "string" && expiries.delete(code);
    },
  };
}

export const addSessionCode = (url: string, code: string): string => `${url}${url.includes("#") ? "" : "#"}${CODE_MARK}${code}`;

/**
 * The address to hand to a window or browser. Without an answer it stays as it is: the page then says how to open
 * it, and an earlier version (which puts the token in the page) still works.
 */
export async function withSessionCode(ctx: Pick<Ctx, "stateDir">, url: string): Promise<string> {
  const token = readUiToken(ctx);
  if (!token) return url;
  try {
    const response = await fetch(new URL(SESSION_CODE_PATH, url), {
      method: "POST",
      headers: { [ENGINE_TOKEN_HEADER]: token, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(ASK_TIMEOUT_MILLISECONDS),
    });
    const answer = (await response.json()) as { data?: { code?: unknown } };
    return typeof answer.data?.code === "string" ? addSessionCode(url, answer.data.code) : url;
  } catch {
    // Not running or not answering: the window shows that itself
    return url;
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function isAllowedLoopbackHost(host: string | null, port: number): boolean {
  if (!host) return false;
  return host === `${LOOPBACK_HOST}:${port}` || host === `localhost:${port}`;
}

export function isAllowedOrigin(origin: string | null, port: number): boolean {
  if (!origin) return true;
  return origin === localUrl(port) || origin === `http://localhost:${port}`;
}

/** The one request without the token: it is what hands the token out. Null for every other request. */
export async function sessionExchange(req: Request, pathname: string, session: { codes: ReturnType<typeof createSessionCodes>; token: string; port: number }): Promise<Response | null> {
  if (req.method !== "POST" || pathname !== SESSION_PATH) return null;
  if (!isAllowedOrigin(req.headers.get("origin"), session.port)) return jsonResponse({ ok: false, code: "forbidden_origin", error: m("server.03") }, 403);
  const isJson = (req.headers.get("content-type") ?? "").toLowerCase().includes("application/json");
  const body = isJson ? ((await req.json().catch(() => null)) as { code?: unknown } | null) : null;
  return session.codes.redeem(body?.code) ? jsonResponse({ ok: true, data: { token: session.token } }) : jsonResponse({ ok: false, code: "unauthorized", error: "Unknown or used code" }, 401);
}
