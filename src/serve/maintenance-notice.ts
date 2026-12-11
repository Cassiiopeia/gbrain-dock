// While the brain is stopped for import and embed, the gbrain port answers at once instead of leaving callers
// (the AI tools' recall and capture hooks) to wait for a refused connection, which takes seconds on Windows.

export interface MaintenanceNotice {
  stop(): void;
}

const NOTICE = { jsonrpc: "2.0", id: null, error: { code: -32000, message: "the brain is busy with maintenance; try again in a few minutes" } };

/** Listens on the gbrain port with a short 503 for every request; null when the port cannot be taken (the callers then see a refused connection as before). */
export function startMaintenanceNotice(host: string, port: number): MaintenanceNotice | null {
  try {
    const server = Bun.serve({ hostname: host, port, fetch: () => Response.json(NOTICE, { status: 503, headers: { "Retry-After": "60" } }) });
    return { stop: () => void server.stop(true) };
  } catch {
    // Port still held or not bindable: no notice.
    return null;
  }
}
