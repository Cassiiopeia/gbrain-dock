// Types of the memory API (GET /memory, GET /memory/own, GET /memory/page, POST /memory/delete): what gbrain holds, as the memory screen shows it.

export type MemoryKind = "worklog" | "session" | "doc" | "note" | "fact";

/** The chips of the screen: every kind, or one. */
export type MemoryFilter = "all" | MemoryKind;

/** How a search finds: meaning = gbrain's hybrid search (embedding vectors + words), exact = the typed text as it is. */
export type MemoryMode = "meaning" | "exact";

/** Rows one answer may hold (the count menu of the screen); the first is the default. */
export const MEMORY_LIMITS = [20, 50, 100, 200] as const;

/** One row of the memory list: a page of gbrain, or one fact an agent saved. */
export interface MemoryItem {
  /** Stable key: "<sourceId>:<slug>" for a page, "fact:<id>" for a fact. */
  id: string;
  kind: MemoryKind;
  /** Page slug; null for a fact. */
  slug: string | null;
  /** Source of the page or fact (gbrain keeps document folders apart from what agents save). */
  sourceId: string;
  /** Fact id; null for a page. */
  factId: number | null;
  title: string;
  /** ISO time the page changed or the fact was saved. */
  date: string | null;
  /** Text around the match (empty in a plain newest-first listing). */
  snippet: string;
  /** Second line when there is no snippet: the tool of a session, the path of a document. */
  hint: string;
  /** Whole text of a fact (a page's text is read with GET /memory/page); null for a page. */
  text: string | null;
  /** false for documents of a document folder: this connection may not delete them. */
  deletable: boolean;
  /** The brain is the user's own, used as is: only read from here. */
  isKeptAsIs?: boolean;
}

export interface MemoryList {
  items: MemoryItem[];
  /** Offset to ask for the next rows; null when there are no more. */
  nextOffset: number | null;
  /** The brain has no search by meaning: a query is matched by words only. */
  isKeywordOnly?: boolean;
}

/** What the dashboard shows of a gbrain used as is. */
export interface MemoryHome {
  /** Another gbrain command holds the brain: nothing could be read right now. */
  isBusy: boolean;
  /** null while the brain is in use. */
  pages: number | null;
  /** Where the brain is; the engine's name when it has no folder. */
  brain: string;
  isServerOn: boolean;
  recent: MemoryItem[];
}

export interface MemoryPage {
  item: MemoryItem;
  text: string;
  /** The text was cut at the display limit. */
  truncated: boolean;
}

/** One deletion: a page (slug and source) or a fact (id). Nothing is deleted in bulk. */
export interface MemoryDeleteRequest {
  slug?: string;
  sourceId?: string;
  factId?: number;
}

export interface MemoryDeleteResult {
  deleted: "page" | "fact";
  id: string;
}

export interface MemoryListParams {
  q?: string;
  filter?: string;
  offset?: string;
  /** One of MEMORY_LIMITS. */
  limit?: string;
  /** A MemoryMode; meaning when missing. */
  mode?: string;
}
