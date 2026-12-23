// The PostgreSQL address typed on the screen. The URL built from it never carries the password:
// gbrain writes that URL into config.json and its migration records.

import { DockError } from "../core/contract.ts";

export const TLS_MODES = ["off", "require", "verify-full"] as const;
export type TlsMode = (typeof TLS_MODES)[number];

export interface PostgresAddress {
  host: string;
  port: number;
  database: string;
  user: string;
  tls: TlsMode;
}

export function parseAddress(input: unknown): PostgresAddress {
  const raw = (input ?? {}) as Record<string, unknown>;
  const text = (name: string) => String(raw[name] ?? "").trim();
  const port = Number(raw.port ?? 5432);
  const host = text("host").replace(/^\[|\]$/g, "");
  if (!host || /[\s/@?#]/.test(host)) throw new DockError("bad_request", "enter the server address (host name or IP)");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new DockError("bad_request", "the port must be a number from 1 to 65535");
  if (!text("database") || !text("user")) throw new DockError("bad_request", "enter the database and the user");
  // Nothing said: encrypted unless the server is this computer
  const tls = TLS_MODES.find((mode) => mode === raw.tls) ?? (isThisComputer(host) ? "off" : "require");
  return { host, port, database: text("database"), user: text("user"), tls };
}

export function passwordlessUrl(address: PostgresAddress): string {
  const host = address.host.includes(":") ? `[${address.host}]` : address.host;
  const mode = address.tls === "off" ? "disable" : address.tls;
  return `postgresql://${encodeURIComponent(address.user)}@${host}:${address.port}/${encodeURIComponent(address.database)}?sslmode=${mode}`;
}

export const isThisComputer = (host: string): boolean => host === "localhost" || host === "::1" || host.startsWith("127.");
