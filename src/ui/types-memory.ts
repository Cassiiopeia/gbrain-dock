// The part of EngineAdapter behind the memory screen: what gbrain holds, one page's text and deleting one item.

import type { MemoryDeleteRequest, MemoryDeleteResult, MemoryHome, MemoryList, MemoryListParams, MemoryPage } from "../core/contract-memory.ts";

export interface MemoryViewMethods {
  /** Search (q) or newest first: params are the query string of GET /memory (q, filter, offset). */
  listMemory(params: MemoryListParams): Promise<MemoryList>;
  /** The dashboard's read of a gbrain used as is. */
  getMemoryHome(): Promise<MemoryHome>;
  /** The text of one page; sourceId tells apart the same slug in two sources. */
  getMemoryPage(slug: string, sourceId?: string): Promise<MemoryPage>;
  /** Deletes one page or forgets one fact; documents of a document folder are refused. */
  deleteMemory(request: MemoryDeleteRequest): Promise<MemoryDeleteResult>;
}
