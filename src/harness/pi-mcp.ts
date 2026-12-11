// pi's gbrain MCP entry. pi (0.81+) has a built-in MCP client that reads <agent dir>/mcp.json, so gbrain-dock wires pi the same
// way as omp: one mcpServers.gbrain entry. Extras over omp's entry: a description for the system prompt, a request
// timeout long enough for `think`, and tool exposure so the 185 gbrain tools (183 KB of schemas) do not all land in the model's context.

import { bearerHeaders } from "./shared.ts";

/** Per-request timeout (seconds) of the pi MCP client; `think` calls the chat model and takes 30-120 s. */
export const PI_MCP_TIMEOUT_SECONDS = 180;

/**
 * Tools declared to the model like built-in tools. Everything else is `deferred`: pi's tool_search loads it on demand.
 * The pick is the brain's read/write core: think (multi-document synthesis), query/search_exact/recall (finding),
 * get_page/entity/entity_timeline/find_conflicts (reading), remember/capture (saving). The ten schemas are about 19 KB (measured on gbrain's tools/list), the full server 183 KB, and `codemode` (the default exposure) would make the model write scripts for every call.
 */
export const PI_DIRECT_TOOLS = ["think", "query", "search_exact", "recall", "get_page", "entity", "entity_timeline", "find_conflicts", "remember", "capture"] as const;

const PI_DESCRIPTION = "Personal knowledge brain (gbrain): search, read and save pages, facts and past sessions; think answers complex multi-document questions with citations";

export function piMcpEntry(url: string, token: string) {
  return {
    type: "http",
    url,
    headers: bearerHeaders(token),
    description: PI_DESCRIPTION,
    timeout: PI_MCP_TIMEOUT_SECONDS,
    exposure: "deferred",
    toolExposure: Object.fromEntries(PI_DIRECT_TOOLS.map((tool) => [tool, "direct"])),
  };
}

/** Whether the installed pi has the `pi mcp` commands (the built-in MCP client). unknown: pi not on PATH or no answer. */
export type PiMcpSupport = "supported" | "unsupported" | "unknown";

const PROBE_TTL_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 10_000;
let probeCache: { at: number; value: PiMcpSupport } | null = null;

/** Forgets the cached answer (tests). */
export function resetPiMcpProbe(): void {
  probeCache = null;
}

export type PiHelpRunner = () => Promise<{ code: number; out: string }>;

const runPiHelp: PiHelpRunner = async () => {
  const proc = Bun.spawn(["pi", "mcp", "--help"], { stdout: "pipe", stderr: "pipe", stdin: "ignore", timeout: PROBE_TIMEOUT_MS });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { code, out };
};

/** `pi mcp --help` prints the add/list commands when the MCP client exists; an older pi prints its general help. Cached for 10 minutes. */
export async function probePiMcp(deps: { run?: PiHelpRunner; now?: () => number } = {}): Promise<PiMcpSupport> {
  const now = deps.now ?? Date.now;
  if (probeCache && now() - probeCache.at < PROBE_TTL_MS) return probeCache.value;
  let value: PiMcpSupport;
  try {
    const { code, out } = await (deps.run ?? runPiHelp)();
    value = code !== 0 ? "unknown" : /pi mcp add/.test(out) ? "supported" : "unsupported";
  } catch {
    // pi is not on PATH (or cannot start): its MCP support cannot be judged, so nothing is reported.
    value = "unknown";
  }
  probeCache = { at: now(), value };
  return value;
}

export const PI_MCP_UPDATE_HINT = "installed pi has no MCP client: update pi (npm i -g @earendil-works/pi-coding-agent); until then only the recall/session extension works and the gbrain_* tools are missing";
