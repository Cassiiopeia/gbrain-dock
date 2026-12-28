// While the brain is stopped for import and embed, the gbrain port answers at once instead of leaving callers
// (the AI tools' recall and capture hooks) to wait for a refused connection, which takes seconds on Windows.

export interface MaintenanceNotice {
  stop(): void;
}

let isRepair = false;

/** While a copied brain is checked or repaired the callers are told that, not "maintenance". */
export async function withRepairNotice<T>(task: () => Promise<T>): Promise<T> {
  isRepair = true;
  try {
    return await task();
  } finally {
    isRepair = false;
  }
}

const notice = () => ({ jsonrpc: "2.0", id: null, error: { code: -32000, message: isRepair ? "the brain is being repaired; try again shortly" : "the brain is busy with maintenance; try again in a few minutes" } });

/** Listens on the gbrain port with a short 503 for every request; null when the port cannot be taken (the callers then see a refused connection as before). */
export function startMaintenanceNotice(host: string, port: number): MaintenanceNotice | null {
  try {
    const server = Bun.serve({ hostname: host, port, fetch: () => Response.json(notice(), { status: 503, headers: { "Retry-After": "60" } }) });
    return { stop: () => void server.stop(true) };
  } catch {
    // Port still held or not bindable: no notice.
    return null;
  }
}
