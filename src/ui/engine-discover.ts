// The folder discovery of the folder screen over the engine API: start, progress/result, cancel, and adding the
// folders the user ticked. Nothing is added unless addFolders is called with a path.

import { m } from "../core/i18n.ts";
import type { DiscoverView } from "../core/contract-discover.ts";
import { cleanDiscoverConfig } from "../core/discover-defaults.ts";
import { DEFAULT_DOC_EXTENSIONS, DOC_EXTENSIONS, docsPathProblem, overlapProblem, pathKey as docsPathKey } from "../core/docs-folders.ts";
import type { DocsFolder } from "../core/config.ts";
import { redactText } from "../core/redact.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import { internalFolderKinds, mapFolderEntries } from "./engine-maintenance.ts";
import type { DocsFolderStatus } from "../core/contract.ts";
import type { AddFoldersRequestItem, AddFoldersResult, EngineAdapter } from "./types.ts";

const SOURCE_PATTERN = /^[A-Za-z0-9_-]+$/;

function safeView(view: DiscoverView): DiscoverView {
  return view.error ? { ...view, error: redactText(view.error) } : view;
}

export function discoverMethods(calls: EngineCalls): Pick<EngineAdapter, "startDiscover" | "getDiscover" | "cancelDiscover" | "retryDiscoverAi" | "addFolders"> {
  return {
    async startDiscover(opts) {
      return safeView(await calls.call<DiscoverView>("POST", "/docs/discover", opts?.ai === undefined ? {} : { ai: opts.ai }));
    },
    async getDiscover() {
      return safeView(await calls.call<DiscoverView>("GET", "/docs/discover"));
    },
    async retryDiscoverAi() {
      return safeView(await calls.call<DiscoverView>("POST", "/docs/discover/retry-ai", {}));
    },
    async cancelDiscover() {
      return safeView(await calls.call<DiscoverView>("DELETE", "/docs/discover"));
    },

    /** Adds the ticked proposals (plain folders or "*" patterns) in one config write; folders already registered are skipped. */
    async addFolders(items: AddFoldersRequestItem[]): Promise<AddFoldersResult> {
      if (!Array.isArray(items) || !items.length) throw new EngineCallError("bad_request", m("engine-discover.01"));
      const config = await calls.getConfig();
      const extensions = cleanDiscoverConfig(config.discover).extensions.filter((ext) => DOC_EXTENSIONS.includes(ext));
      const known = new Set(config.docsFolders.map((entry) => docsPathKey(entry.path)));
      const added: DocsFolder[] = [];
      const registered = config.docsFolders.map((entry) => entry.path);
      const skipped: { path: string; reason: string }[] = [];
      const internalKinds = await internalFolderKinds(calls, items.map((item) => (typeof item?.path === "string" ? item.path.trim() : "")));
      for (const [index, item] of items.entries()) {
        const path = typeof item?.path === "string" ? item.path.trim() : "";
        const problem = docsPathProblem(path);
        if (problem) {
          skipped.push({ path, reason: problem });
          continue;
        }
        // Never accepted from the finder: own data of GBrain or a tool
        if (internalKinds[index]) {
          skipped.push({ path, reason: m("docs-folders.internalFolder") });
          continue;
        }
        if (known.has(docsPathKey(path))) {
          skipped.push({ path, reason: m("engine-discover.02") });
          continue;
        }
        // Folders that overlap a registered one are skipped (their documents would be indexed twice); a big folder is allowed.
        const unfit = overlapProblem(path, registered);
        if (unfit) {
          skipped.push({ path, reason: unfit });
          continue;
        }
        known.add(docsPathKey(path));
        registered.push(path);
        const source = typeof item.source === "string" && SOURCE_PATTERN.test(item.source.trim()) ? item.source.trim() : config.ingest.source;
        added.push({ path, source, extensions: extensions.length ? extensions : [...DEFAULT_DOC_EXTENSIONS] });
      }
      if (added.length) await calls.putConfig({ docsFolders: [...config.docsFolders, ...added] });
      return { added: added.map((entry) => entry.path), skipped, folders: mapFolderEntries(await calls.call<DocsFolderStatus[]>("GET", "/docs")) };
    },
  };
}
