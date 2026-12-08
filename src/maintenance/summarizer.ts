// Session summarizer used by the worklog job. Every provider goes through core/llm.ts (the model chosen at
// onboarding); provider claude-cli runs `claude --print` with the CLI's own login instead of an HTTP call.

import type { Language } from "../core/i18n.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { complete, gbrainModel } from "../core/llm.ts";
import { netFetch, type NetFetch } from "../core/network.ts";
import { getSecret } from "../core/secrets.ts";
import { asBooleanOr, asTextOr } from "./mcp-client.ts";

/** Takes the (already truncated) transcript, returns the summary markdown. */
export type Summarizer = (input: string) => Promise<string>;

const PROMPTS = {
  en: [
    "Below is the transcript of one session between a developer and an AI coding tool. Write a work summary of this session in English.",
    "Format (markdown; write 'none' for empty sections):",
    "## Task",
    "(issue numbers, branches and repository names exactly as they appear)",
    "## Done",
    "(3 to 8 items: what was done and how far it got)",
    "## Causes and findings",
    "(confirmed causes and facts learned; mark guesses as 'guess')",
    "## Decisions",
    "(directions, preferences and corrections the user gave)",
    "## Next",
    "(work left)",
    "Rules: do not invent anything that is not in the transcript. No greetings or text outside the format.",
    "",
    "=== Transcript ===",
    "",
  ].join("\n"),
  ko: [
    "다음은 개발자가 AI 코딩 도구와 나눈 한 세션의 대화 기록이다. 이 세션의 업무 요약을 한국어로 써라.",
    "형식(마크다운, 해당 없는 항목은 '없음'):",
    "## 일감",
    "(이슈 번호·브랜치·레포 이름이 보이면 그대로)",
    "## 한 일",
    "(무엇을 어디까지 했는지 3~8개 항목)",
    "## 원인·발견",
    "(확정된 원인, 알아낸 사실. 추측은 '추정'이라고 표시)",
    "## 결정",
    "(사용자가 정한 방향·선호·정정)",
    "## 다음 할 일",
    "(남은 작업)",
    "규칙: 대화에 없는 내용은 만들지 않는다. 형식 밖의 인사말·설명은 쓰지 않는다.",
    "",
    "=== 대화 기록 ===",
    "",
  ].join("\n"),
  "zh-CN": [
    "下面是开发者与 AI 编程工具之间一次会话的记录。请用简体中文写出这次会话的工作总结。",
    "格式（Markdown；没有内容的部分写“无”）：",
    "## 任务",
    "（原样保留出现的 issue 编号、分支和仓库名）",
    "## 已完成",
    "（3 到 8 条：做了什么、做到哪一步）",
    "## 原因与发现",
    "（已确认的原因和了解到的事实；推测请标注“推测”）",
    "## 决定",
    "（用户给出的方向、偏好和更正）",
    "## 下一步",
    "（剩余工作）",
    "规则：不要编造记录中没有的内容。不要写格式之外的问候或说明。",
    "",
    "=== 会话记录 ===",
    "",
  ].join("\n"),
} as const;

/** The summary prompt in the configured language; the transcript follows it directly. */
export function worklogPrompt(language: Language): string {
  return PROMPTS[language] ?? PROMPTS.en;
}

/** English prompt, kept as a named export for callers and tests. */
export const WORKLOG_PROMPT = PROMPTS.en;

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

/** Command line for provider claude-cli. Empty strings reach claude as real empty arguments (Bun quotes them). */
export function claudeArgs(claudeBin: string, model: string): string[] {
  return [claudeBin, "--print", "--output-format", "json", "--model", model, "--tools", "", "--strict-mcp-config", "--setting-sources", ""];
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
  const child = Bun.spawn(cmd, { env: opts.env, stdin: opts.stdin, stdout: "pipe", stderr: "ignore", windowsHide: true });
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

export function makeSummarizer(ctx: Ctx, deps: SummarizerDeps = {}): Summarizer {
  const spawn = deps.spawn ?? realSummarizerSpawn;
  const fetchImpl = deps.fetch ?? netFetch(ctx.config);
  return async (input) => {
    const cfg = ctx.config.summarize;
    const key = await (deps.apiKey ?? (() => getSecret(ctx, "api-key").catch(() => null)))();
    return complete(
      ctx.config,
      key,
      { prompt: worklogPrompt(ctx.config.language) + input, timeoutMs: cfg.timeoutSeconds * 1000 },
      { fetch: fetchImpl, runClaude: (prompt, opts) => runClaude(ctx, spawn, prompt, opts) },
    );
  };
}
