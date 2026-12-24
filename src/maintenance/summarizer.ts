// Session summarizer used by the worklog job. Every provider goes through core/llm.ts (the model chosen at
// onboarding); provider claude-cli runs `claude --print` with the CLI's own login instead of an HTTP call.

import type { Language } from "../core/i18n.ts";
import type { AppConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { sha256 } from "../core/fsutil.ts";
import { complete, gbrainModel } from "../core/llm.ts";
import { netFetch, type NetFetch } from "../core/network.ts";
import { getSecret } from "../core/secrets.ts";
import { asBooleanOr, asTextOr } from "./mcp-client.ts";
import { spawnHidden } from "../core/hidden-process.ts";

/** Takes the (already truncated) transcript, returns the summary markdown. `onModel` is told which model wrote the answer (the main one, or the fallback after the main one failed). */
export type Summarizer = (input: string, onModel?: (model: string) => void) => Promise<string>;

/** Layout version of the summary text. A new number makes every session summarize again (see worklog.ts), one at a time. */
export const SUMMARY_FORMAT = 2;

/** What worklog-state.json and the failure ledger keep per session: the text hash and the summary layout version. */
export function summaryStamp(transcript: string): string {
  return `${sha256(transcript)}:f${SUMMARY_FORMAT}`;
}

/** Section titles of a summary, in order, per language; a model that drifts to other titles gets one more try. */
import prompts from "../summary-prompts.json";
import { toLanguage } from "../core/i18n.ts";
function promptFor(language: Language) {
  return prompts[toLanguage(language) as keyof typeof prompts] ?? prompts.en;
}
export const HEADINGS = Object.fromEntries(Object.entries(prompts).map(([id, row]) => [id, row.HEADINGS]));

/** The summary prompt in the configured language; the transcript follows it directly. */
export function worklogPrompt(language: Language): string {
  return promptFor(language).PROMPTS;
}

const HAN = /\p{Script=Han}/gu;
const HANGUL = /\p{Script=Hangul}/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const LATIN = /\p{Script=Latin}/gu;

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

/** Letters of a script the language does not use, and the letters of the language's own script. */
function scriptCounts(text: string, language: Language): { foreign: number; native: number } {
  const han = count(text, HAN);
  const hangul = count(text, HANGUL);
  const kana = count(text, KANA);
  if (language === "ko") return { foreign: han + kana, native: hangul };
  if (language === "zh-CN") return { foreign: hangul + kana, native: han };
  // Japanese writes with both han characters and kana
  if (language === "ja") return { foreign: hangul, native: han + kana };
  return { foreign: han + hangul + kana, native: count(text, LATIN) };
}

/** Share of letters in a script foreign to the summary language (Chinese in a Korean summary, Korean in a Chinese one); a model that slips has many. */
export function foreignScriptRatio(text: string, language: Language): number {
  const { foreign, native } = scriptCounts(text, toLanguage(language));
  return foreign + native === 0 ? 0 : foreign / (foreign + native);
}

/** Problems of one answer: missing headings, plus one when foreign-script text slipped in (more than 3% of the letters and at least 6 of them). */
function defects(text: string, language: Language): number {
  const isMixed = scriptCounts(text, toLanguage(language)).foreign >= 6 && foreignScriptRatio(text, language) > 0.03;
  return promptFor(language).HEADINGS.filter((heading) => !text.includes(heading)).length + (isMixed ? 1 : 0);
}

/** Wraps a summarizer: when the answer lacks the required headings or mixes in a foreign script it asks once more and keeps the better of the two. */
export function withFormatCheck(summarize: Summarizer, language: Language): Summarizer {
  return async (input, onModel) => {
    let firstModel = "";
    let secondModel = "";
    const first = await summarize(input, (model) => (firstModel = model));
    if (defects(first, language) === 0) {
      if (firstModel) onModel?.(firstModel);
      return first;
    }
    const isMixed = foreignScriptRatio(first, language) > 0.03;
    const second = await summarize(input + promptFor(language).REPAIR_NOTES + promptFor(language).HEADINGS.join(", ") + (isMixed ? promptFor(language).FOREIGN_NOTES : ""), (model) => (secondModel = model));
    const better = defects(second, language) < defects(first, language);
    const model = better ? secondModel : firstModel;
    if (model) onModel?.(model);
    return better ? second : first;
  };
}

export interface SpawnResult {
  exitCode: number | null;
  stdout: string;
  timedOut: boolean;
}

/** Runs a process with stdin bytes, stdout captured, stderr discarded; kills it after timeoutMs. */
export type SummarizerSpawn = (cmd: string[], opts: { env: Record<string, string>; stdin: Uint8Array; timeoutMs: number }) => Promise<SpawnResult>;

export interface SummarizerDeps {
  fetch?: NetFetch;
  apiKey?: () => Promise<string | null>;
  spawn?: SummarizerSpawn;
}

const SCRUBBED_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"];

/** java.lang.String.trim(): strips code units <= U+0020 only. */
export function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start++;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--;
  return text.slice(start, end);
}

/** UTF-8 bytes the way Java's String.getBytes(UTF_8) makes them: a lone surrogate becomes '?'. */
export function javaUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "?"));
}

/** Command line for provider claude-cli. Empty strings reach claude as real empty arguments (Bun quotes them). No session file is kept, so Dock's own call never shows up as a conversation. */
export function claudeArgs(claudeBin: string, model: string): string[] {
  return [claudeBin, "--print", "--no-session-persistence", "--output-format", "json", "--model", model, "--tools", "", "--strict-mcp-config", "--setting-sources", ""];
}

/** Environment for claude: API-key routing removed so the CLI uses its own subscription login. */
export function claudeEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  const windows = process.platform === "win32";
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    // Windows environment names are case-insensitive, as in Java's ProcessBuilder map there.
    const scrubbed = SCRUBBED_ENV.some((key) => (windows ? key.toUpperCase() === name.toUpperCase() : key === name));
    if (scrubbed || name.startsWith("CLAUDE_CODE_USE_")) continue;
    out[name] = value;
  }
  return out;
}

/** Reads `claude --output-format json` output: one envelope, or an event array whose last type=result wins. */
export function parseClaudeOutput(stdout: string, exitCode: number | null): string {
  let envelope: unknown = undefined;
  if (stdout.trim() !== "") {
    try {
      envelope = JSON.parse(stdout);
    } catch (e) {
      // Not JSON: the CLI crashed or printed a plain error; surface the start of it.
      throw new Error(`claude output is not JSON: ${errorMessage(e)}: ${stdout.slice(0, 300)}`);
    }
  }
  if (Array.isArray(envelope)) {
    let picked: unknown = envelope;
    for (const event of envelope) {
      if (event && typeof event === "object" && asTextOr((event as Record<string, unknown>).type, "") === "result") picked = event;
    }
    envelope = picked;
  }
  const node = envelope && typeof envelope === "object" && !Array.isArray(envelope) ? (envelope as Record<string, unknown>) : {};
  if (asBooleanOr(node.is_error, false)) {
    throw new Error(`claude error ${asTextOr(node.api_error_status, "")}: ${asTextOr(node.result, "")}`);
  }
  const summary = javaTrim(asTextOr(node.result, "") ?? "");
  if (summary === "") throw new Error(`claude returned an empty answer (exit ${exitCode})`);
  return summary;
}

export const realSummarizerSpawn: SummarizerSpawn = async (cmd, opts) => {
  const child = spawnHidden(cmd, { env: opts.env, stdin: opts.stdin, stdout: "pipe", stderr: "ignore" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, opts.timeoutMs);
  try {
    const [stdout, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return { exitCode, stdout, timedOut };
  } finally {
    clearTimeout(timer);
  }
};

function resolveClaude(ctx: Ctx): string {
  const configured = ctx.config.ai.claudeBin;
  if (configured) return configured;
  const pathKey = Object.keys(ctx.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  return Bun.which("claude", { PATH: ctx.env[pathKey] ?? "" }) ?? "claude";
}

/** One `claude --print` call: prompt on stdin, the result text back. Used for summaries and the connection test. */
export async function runClaude(ctx: Ctx, spawn: SummarizerSpawn, prompt: string, opts: { model: string; claudeBin: string | null; timeoutMs: number }): Promise<string> {
  const bin = opts.claudeBin || resolveClaude(ctx);
  const result = await spawn(claudeArgs(bin, opts.model), { env: claudeEnv(ctx.env), stdin: javaUtf8(prompt), timeoutMs: opts.timeoutMs });
  if (result.timedOut) throw new Error(`claude did not answer within ${Math.round(opts.timeoutMs / 1000)} s`);
  return parseClaudeOutput(result.stdout, result.exitCode);
}

/** The model string recorded as summarized_by on worklog pages ("<provider>:<model>"). */
export function summaryModel(ctx: Ctx): string {
  return gbrainModel(ctx.config) ?? "none";
}

/** An unanswered request is worded so the failure classes (core/failure-reason.ts) see a timeout. */
function withTimeoutWording(error: unknown): Error {
  const message = errorMessage(error);
  return /^no answer within/.test(message) ? new Error(`timed out: ${message}`) : error instanceof Error ? error : new Error(message);
}

/** Main model first; when it fails for any reason but a rejected key, the fallback model (same provider) gets one try and its error is reported if it fails too. */
export function makeSummarizer(ctx: Ctx, deps: SummarizerDeps = {}): Summarizer {
  const spawn = deps.spawn ?? realSummarizerSpawn;
  const fetchImpl = deps.fetch ?? netFetch(ctx.config);
  const ask = (config: AppConfig, input: string): Promise<string> =>
    (async () => {
      const key = await (deps.apiKey ?? (() => getSecret(ctx, "api-key").catch(() => null)))();
      return complete(
        config,
        key,
        { prompt: worklogPrompt(config.language) + input, timeoutMs: config.summarize.timeoutSeconds * 1000, effort: config.summarize.effort },
        { fetch: fetchImpl, runClaude: (prompt, opts) => runClaude(ctx, spawn, prompt, opts) },
      );
    })().catch((e) => {
      throw withTimeoutWording(e);
    });
  const mainModel = ctx.config.ai.model.trim();
  const fallbackModel = ctx.config.summarize.fallbackModel?.trim() ?? "";
  return async (input, onModel) => {
    try {
      const text = await ask(ctx.config, input);
      onModel?.(summaryModel(ctx));
      return text;
    } catch (e) {
      // The same key serves both models, so a rejected key would fail again.
      if (!fallbackModel || fallbackModel === mainModel || /API key|HTTP (?:401|403)\b/i.test(errorMessage(e))) throw e;
      const config = { ...ctx.config, ai: { ...ctx.config.ai, model: fallbackModel } };
      const text = await ask(config, input);
      onModel?.(gbrainModel(config) ?? fallbackModel);
      return text;
    }
  };
}

/** Share of Han letters among the Han and Hangul letters: the Chinese mixed into a Korean summary (used by tools/summary-bench). */
export function chineseMixRatio(text: string): number {
  return foreignScriptRatio(text, "ko");
}
