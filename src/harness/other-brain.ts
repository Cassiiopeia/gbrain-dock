// An AI tool whose own gbrain entry points somewhere other than gbrain-dock's server (its own `gbrain serve`, another port, another host):
// what it saves and finds there is not in the brain gbrain-dock runs. The entry is the user's own, so it is only reported.

import { isLoopback } from "../core/network.ts";
import { ITEM_MCP } from "./shared.ts";
import type { Finding } from "./types.ts";

export interface OtherBrain {
  /** http: the entry calls a server by address; program: the tool starts its own gbrain. */
  kind: "http" | "program";
  host: string | null;
  port: number | null;
  /** The command a program entry starts (secrets masked). */
  command: string | null;
  /** The config file that holds the entry. */
  path: string;
  /** The port gbrain-dock's own server listens on. */
  dockPort: number;
}

/** The user's own gbrain entry when it does not lead to gbrain-dock's server; null when there is none or it does. */
export function otherBrainOf(findings: readonly Finding[], dockPort: number): OtherBrain | null {
  const entry = findings.find((finding) => finding.item === ITEM_MCP && (finding.state === "foreign" || finding.state === "official") && finding.address);
  const address = entry?.address;
  if (!entry || !address) return null;
  if (address.kind === "program") return { kind: "program", host: null, port: null, command: address.command, path: entry.path, dockPort };
  if (isLoopback(address.host) && address.port === dockPort) return null;
  return { kind: "http", host: address.host, port: address.port, command: null, path: entry.path, dockPort };
}
