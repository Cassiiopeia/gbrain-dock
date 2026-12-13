export interface AdminViewMethods {
  /** One admin-mode engine route (`/admin…`), answered with its data. */
  adminRequest(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown>;
}
