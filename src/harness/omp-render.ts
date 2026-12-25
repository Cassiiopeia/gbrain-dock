// Rendering of the files gbrain-dock writes for omp and pi: the recall/capture extension, the omp MCP entry and the AGENTS.md rules block.

import { CLI_NAME, DISPLAY_NAME } from "../core/product.ts";
import type { AppConfig } from "../core/config.ts";
import { captureOffPeriodsPath, savedTurnsDir } from "../core/capture-off-periods.ts";
import { uiUrl } from "../core/endpoints.ts";
import { toLanguage } from "../core/i18n.ts";
import { captureLanguageSettings, languageRow } from "../core/summary-languages.ts";
import { agentRulesTemplates } from "../core/locale-macro.ts" with { type: "macro" };
import { MCP_SERVER_NAME, bearerHeaders } from "./shared.ts";
import skipRules from "../../templates/omp/session-rules.json";
import secretRules from "../../templates/omp/secret-rules.json";
import coreTemplate from "../../templates/omp/gbrain-memory.core.ts.tmpl" with { type: "text" };
import ompTemplate from "../../templates/omp/gbrain-memory.omp.ts.tmpl" with { type: "text" };
import savedTurnsTemplate from "../../templates/omp/gbrain-memory.saved-turns.ts.tmpl" with { type: "text" };
import piTemplate from "../../templates/omp/gbrain-memory.pi.ts.tmpl" with { type: "text" };

export type Kind = "omp" | "pi";

const RULES = agentRulesTemplates();

/** The managed extension for one harness, with the recall/capture settings of the config baked in. */
export function renderExtension(kind: Kind, config: AppConfig, stateDir: string): string {
  const settings = {
    language: toLanguage(config.language),
    recall: {
      enabled: config.recall.enabled,
      mode: config.recall.mode,
      minPromptChars: config.recall.minPromptChars,
      timeoutMs: config.recall.timeoutMs,
      pauseSeconds: config.recall.pauseSeconds,
      limit: config.recall.limit,
      snippetChars: config.recall.snippetChars,
    },
    capture: { sessions: config.capture.sessions, maskSecrets: config.capture.maskSecrets, shouldSkipNonConversations: config.capture.shouldSkipNonConversations, offPeriodsFile: captureOffPeriodsPath(stateDir), savedTurnsDir: savedTurnsDir(stateDir), brain: config.paths.gbrainHome ?? "" },
    skipRules,
    secretRules,
    languages: captureLanguageSettings(),
  };
  const entry = kind === "omp" ? ompTemplate : piTemplate;
  return entry
    .replace("@@SETTINGS@@", () => JSON.stringify(settings, null, "\t").replace(/\n/g, "\n"))
    .replace("@@CORE@@", () => `${coreTemplate.trim()}\n\n${savedTurnsTemplate.trim()}`)
    .replace(/\r\n/g, "\n");
}

export function mcpEntry(url: string, token: string) {
  return { type: "http", url, headers: bearerHeaders(token) };
}

/** Values the rules block names: agents sharing the brain, and where the server runs. */
export interface RulesEnv {
  /** Every agent on this PC that uses the brain, e.g. omp, ompb, pi, Claude Code. */
  tools: string[];
  /** Agents whose conversations are captured as session pages. */
  sessionTools: string[];
  mcpUrl: string;
}

/** "(path, path)" of the docs folders importing into the source the rules describe; empty when none. */
function docsOfSource(config: AppConfig, source: string): string {
  const paths = config.docsFolders.filter((entry) => entry.source === source).map((entry) => entry.path);
  return paths.length ? `(${paths.join(", ")})` : "";
}

/**
 * Body of the brain-first rules block in AGENTS.md, rendered from templates/omp/agents-rules.<lang>.md.tmpl (English without one).
 * Lines tagged [omp]/[pi] are kept for that harness only, [recall]/[norecall] by config.recall.enabled.
 */
export function rulesBody(kind: Kind, config: AppConfig, env: RulesEnv): string {
  const language = toLanguage(config.language);
  const isOmp = kind === "omp";
  // pi names MCP tools mcp__<server>__<tool>; omp lists them by their plain names.
  const tool = (name: string) => (isOmp ? `\`${name}\`` : `\`mcp__${MCP_SERVER_NAME}__${name}\``);
  const values: Record<string, string> = {
    TOOLS: (env.tools.length ? env.tools : [kind]).join(languageRow(language).LIST_SEPARATOR),
    SESSION_TOOLS: (env.sessionTools.length ? env.sessionTools : [kind]).join("/"),
    MCP_URL: env.mcpUrl,
    SERVER: DISPLAY_NAME,
    CLI: CLI_NAME,
    UI_URL: uiUrl(config.uiPort),
    BIND: config.bind,
    DOCS: docsOfSource(config, "common"),
    QUERY: tool("query"),
    GET_PAGE: tool("get_page"),
    REMEMBER: tool("remember"),
    THINK: tool("think"),
    ENTITY_TOOLS: ["entity", "entity_timeline", "find_conflicts"].map(tool).join("·"),
    PAGE_TOOLS: isOmp ? "`put_page`·`capture`" : tool("capture"),
  };
  const keep: Record<string, boolean> = { omp: isOmp, pi: !isOmp, recall: config.recall.enabled, norecall: !config.recall.enabled };
  const lines: string[] = [];
  for (const line of (RULES[language] ?? RULES.en).replace(/\r\n/g, "\n").split("\n")) {
    const tag = line.match(/^\[(omp|pi|recall|norecall)\]/);
    if (!tag) lines.push(line);
    else if (keep[tag[1]]) lines.push(line.slice(tag[0].length));
  }
  return lines
    .join("\n")
    .replace(/\{\{(\w+)\}\}/g, (placeholder, key: string) => values[key] ?? placeholder)
    .trim();
}
