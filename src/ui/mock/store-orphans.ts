// Mock of the documents-without-a-file dialog for the dev server (--mock): two made-up documents and one that cannot go.

import type { OrphanDoc, OrphanRequest, OrphanResult, RemovedDoc } from "../../core/contract-orphans.ts";
import type { MemoryViewMethods } from "../types-memory.ts";

const HOURS = 72;
const doc = (slug: string, title: string, path: string): OrphanDoc => ({ slug, sourceId: "common", title, path });

export function mockOrphans(): Pick<MemoryViewMethods, "scanOrphans" | "deleteOrphans" | "restoreOrphans"> {
  let items = [doc("old-release-notes", "Old release notes", "D:\\docs\\old-release-notes.md"), doc("notes/draft-plan", "Draft plan", "D:\\docs\\notes\\draft-plan.md")];
  const blocked = [doc("shared-guide", "Shared guide", "C$/docs/shared-guide.md")];
  let removed: RemovedDoc[] = [];
  const has = (request: OrphanRequest, item: OrphanDoc) => request.items.some((wanted) => wanted.slug === item.slug);
  const done = (count: number): OrphanResult => ({ done: count, failures: [], isStopped: false });
  return {
    scanOrphans: async () => ({ isSupported: true, items, blocked, isMore: false, restoreHours: HOURS, removed }),
    deleteOrphans: async (request) => {
      const now = Date.now();
      const gone = items.filter((item) => has(request, item));
      removed = [...removed, ...gone.map((item) => ({ ...item, at: new Date(now).toISOString(), until: new Date(now + HOURS * 3_600_000).toISOString() }))];
      items = items.filter((item) => !has(request, item));
      return done(gone.length);
    },
    restoreOrphans: async (request) => {
      const back = removed.filter((item) => has(request, item));
      removed = removed.filter((item) => !has(request, item));
      items = [...items, ...back.map(({ slug, sourceId, title, path }) => ({ slug, sourceId, title, path }))];
      return done(back.length);
    },
  };
}
