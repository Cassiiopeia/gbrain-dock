// The session page of a past conversation. It is rendered by the same code the omp/pi extension uses for live saves
// (the shared core of templates/omp/gbrain-memory.core.ts.tmpl), so an imported session has the slug, front matter, body
// layout, length limits, secret masking and skip rules of a live one, and the two never drift apart.

import { basename } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AppConfig } from "../core/config.ts";
import type { SessionSkipReason } from "../core/sessions-overview.ts";
import skipRules from "../../templates/omp/session-rules.json";
import secretRules from "../../templates/omp/secret-rules.json";
import { toLanguage } from "../core/i18n.ts";
import { captureLanguageSettings } from "../core/summary-languages.ts";
import coreTemplate from "../../templates/omp/gbrain-memory.core.ts.tmpl" with { type: "text" };
import savedTurnsTemplate from "../../templates/omp/gbrain-memory.saved-turns.ts.tmpl" with { type: "text" };

/** A session in the shape the live capture hands over: omp-style entries ({ type: "message", timestamp, message: { role, content } }). */
export interface SessionInfo {
  sessionId: string;
  startedAt: string;
  cwd: string;
  name: string;
  entries: readonly unknown[];
  /** Lines of the session file in a format this version does not know. */
  skippedLines?: number;
}

export interface PageIo {
  /** Content of a page, null when there is none; throws when it cannot be read whole. */
  read(slug: string): Promise<string | null>;
  write(slug: string, content: string): Promise<void>;
}

export type SaveOutcome = { slug: string; isWritten: boolean; hasSkipped: boolean } | null;

export type RenderPage = (tool: string, session: SessionInfo) => { slug: string; content: string } | null;

/** What the shared core template offers besides the page itself. */
export interface SessionCore {
  sessionPage: RenderPage;
  /** userTexts: the user messages in order; null when the page layout is unknown (then only the folder can tell). */
  sessionSkipReason(cwd: string, userTexts: readonly string[] | null): SessionSkipReason | null;
  /** User messages of a stored page body (after the front matter); [] when only the header is there, null when the layout is unknown. */
  storedPageUserTexts(body: string): string[] | null;
  pageSlug(tool: string, session: SessionInfo): string;
  readSavedTurns(dir: string, tool: string, sessionId: string): { slug: string } | null;
  /** templates/omp/gbrain-memory.saved-turns.ts.tmpl, shared with the omp/pi extensions. */
  saveTurns(tool: string, session: SessionInfo, periods: readonly { from: string; to: string | null }[], isOffIncluded: boolean, dir: string, brain: string, io: PageIo): Promise<SaveOutcome>;
}

let transpiled: string | null = null;
const cores = new Map<string, SessionCore>();

/** The shared core for the capture settings of this config (language, secret masking and skipping are baked into it, as in the extension). */
export function sessionCore(config: AppConfig): SessionCore {
  const language = toLanguage(config.language);
  const key = `${language}|${config.capture.maskSecrets}|${config.capture.shouldSkipNonConversations}`;
  const known = cores.get(key);
  if (known) return known;
  transpiled ??= new Bun.Transpiler({ loader: "ts" }).transformSync(`${coreTemplate}\n${savedTurnsTemplate}`);
  // The core only needs these names from its surroundings; its network and file helpers are never called here.
  const settings = {
    language,
    recall: { timeoutMs: 8000, pauseSeconds: 0, mode: "always", enabled: false, minPromptChars: 8, limit: 5, snippetChars: 400 },
    capture: { sessions: true, maskSecrets: config.capture.maskSecrets, shouldSkipNonConversations: config.capture.shouldSkipNonConversations },
    skipRules,
    secretRules,
    languages: captureLanguageSettings(),
  };
  const build = new Function("SETTINGS", "existsSync", "readFileSync", "basename", "mkdirSync", "writeFileSync", `${transpiled}\nreturn { sessionPage, sessionSkipReason, storedPageUserTexts, pageSlug, readSavedTurns, saveTurns };`);
  const core = build(settings, existsSync, readFileSync, basename, mkdirSync, writeFileSync) as SessionCore;
  cores.set(key, core);
  return core;
}

/** The page renderer for the capture settings of this config. */
export const pageRenderer = (config: AppConfig): RenderPage => sessionCore(config).sessionPage;
