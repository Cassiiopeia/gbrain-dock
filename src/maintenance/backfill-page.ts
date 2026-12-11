// The session page of a past conversation. It is rendered by the same code the omp/pi extension uses for live saves
// (the shared core of templates/omp/gbrain-memory.core.ts.tmpl), so an imported session has the slug, front matter, body
// layout, length limits and secret masking of a live one, and the two never drift apart.

import { basename } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type { AppConfig } from "../core/config.ts";
import coreTemplate from "../../templates/omp/gbrain-memory.core.ts.tmpl" with { type: "text" };

/** A session in the shape the live capture hands over: omp-style entries ({ type: "message", timestamp, message: { role, content } }). */
export interface SessionInfo {
  sessionId: string;
  startedAt: string;
  cwd: string;
  name: string;
  entries: readonly unknown[];
}

export type RenderPage = (tool: string, session: SessionInfo) => { slug: string; content: string } | null;

let transpiled: string | null = null;
const renderers = new Map<string, RenderPage>();

/** The page renderer for the capture settings of this config (language and secret masking are baked into it, as in the extension). */
export function pageRenderer(config: AppConfig): RenderPage {
  const key = `${config.language}|${config.capture.maskSecrets}`;
  const known = renderers.get(key);
  if (known) return known;
  transpiled ??= new Bun.Transpiler({ loader: "ts" }).transformSync(coreTemplate);
  // The core only needs these names from its surroundings; its network and file helpers are never called here.
  const settings = { language: config.language, recall: { timeoutMs: 20000, enabled: false, minPromptChars: 8, limit: 5, snippetChars: 400 }, capture: { sessions: true, maskSecrets: config.capture.maskSecrets } };
  const build = new Function("SETTINGS", "existsSync", "readFileSync", "basename", `${transpiled}\nreturn sessionPage;`);
  const render = build(settings, existsSync, readFileSync, basename) as RenderPage;
  renderers.set(key, render);
  return render;
}
