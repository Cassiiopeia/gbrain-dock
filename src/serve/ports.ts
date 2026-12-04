// Local TCP port checks: whether something already listens on a port, and a free port to suggest instead.

import { connect, createServer } from "node:net";
import { LOOPBACK_HOST } from "../core/endpoints.ts";

export type PortInUse = (port: number) => Promise<boolean>;

/** True when a TCP connection to host:port is accepted (some process listens there). */
export function isPortInUse(port: number, opts: { host?: string; timeoutMs?: number } = {}): Promise<boolean> {
  const host = !opts.host || opts.host === "0.0.0.0" ? LOOPBACK_HOST : opts.host;
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (isUsed: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(isUsed);
    };
    const timer = setTimeout(() => done(false), opts.timeoutMs ?? 1000);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** True when this process could listen on host:port right now. */
export function canListen(port: number, host = LOOPBACK_HOST): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/** The first port from `start` upward that nobody listens on and that is not in `avoid`, or null within `limit` tries. */
export async function findFreePort(start: number, avoid: number[] = [], opts: { inUse?: PortInUse; listenable?: (port: number) => Promise<boolean>; limit?: number } = {}): Promise<number | null> {
  const inUse = opts.inUse ?? ((port: number) => isPortInUse(port));
  const listenable = opts.listenable ?? ((port: number) => canListen(port));
  for (let port = start, tries = 0; port <= 65535 && tries < (opts.limit ?? 50); port++, tries++) {
    if (avoid.includes(port)) continue;
    if (!(await inUse(port)) && (await listenable(port))) return port;
  }
  return null;
}
