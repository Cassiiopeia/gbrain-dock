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
export const HEADINGS: Record<Language, readonly string[]> = {
  en: ["## Summary", "## Keywords", "## Issues", "## Done", "## Causes and findings", "## Decisions", "## Next"],
  ko: ["## 요약", "## 키워드", "## 일감", "## 한 일", "## 원인·발견", "## 결정", "## 다음 할 일"],
  "zh-CN": ["## 摘要", "## 关键词", "## 事项", "## 已完成", "## 原因与发现", "## 决定", "## 下一步"],
};

const PROMPTS: Record<Language, string> = {
  en: [
    "You read the transcript of one session between a developer and an AI coding tool (omp, pi, Claude Code and similar) and write a work summary that AI agents and people can search later to pick the work up again.",
    "Write in English. Keep code, file paths, commands and proper names exactly as they appear.",
    "Use these 7 headings in this order and spelling. Do not rename or drop them. Write 'none' when a section has nothing.",
    "## Summary\n(one sentence on what the session did. On the next line write one of: 'Status: done', 'Status: in progress', 'Status: on hold', 'Status: research only')",
    "## Keywords\n(search words, comma separated: issue numbers, repositories, feature names, error messages, main file names; only what is in the transcript)",
    "## Issues\n(issue numbers, branches and repository names exactly as they appear)",
    "## Done\n(4 to 10 items on what was done and how far it got. Commit hashes, changed file and class names, commands run and their results, MR/PR numbers go in as they appear)",
    "## Causes and findings\n(confirmed causes and facts learned. End each item with '(confirmed)' when it has evidence, '(guess)' for a guess, '(unverified)' for something not checked. Add file and line numbers when the transcript has them)",
    "## Decisions\n(directions, preferences and corrections the user gave)",
    "## Next\n(remaining work and what is still unchecked, as '- [ ] ' checkbox items. Start with what whoever takes over can do right away)",
    "Rules: do not invent anything that is not in the transcript. Never write passwords, tokens or API key values. Do not repeat yourself. No greetings, explanations or code-block wrapping outside the format.",
    "",
    "=== Transcript ===",
    "",
  ].join("\n"),
  ko: [
    "너는 개발자가 AI 코딩 도구(omp, pi, Claude Code 등)와 나눈 한 세션의 대화 기록을 읽고, 나중에 AI 에이전트와 사람이 검색해서 이어서 작업할 수 있는 업무 요약을 쓰는 기록 담당자다.",
    "반드시 한국어로 쓴다. 코드, 파일 경로, 명령어, 고유명사는 원문 그대로 둔다.",
    "아래 7개 제목을 이 순서와 이 표기 그대로 쓴다. 제목을 영어로 바꾸거나 빼지 않는다. 해당 내용이 없으면 '없음'이라고 쓴다.",
    "## 요약\n(이 세션이 무엇을 했는지 한 문장. 다음 줄에 '상태: 완료', '상태: 진행 중', '상태: 보류', '상태: 조사만 함' 중 하나를 쓴다)",
    "## 키워드\n(검색에 쓸 단어를 쉼표로: 일감 번호, 레포, 기능 이름, 에러 문구, 주요 파일 이름. 대화에 나온 것만)",
    "## 일감\n(일감 번호, 브랜치, 레포 이름이 보이면 그대로)",
    "## 한 일\n(무엇을 어디까지 했는지 4~10개 항목. 커밋 해시, 바꾼 파일·클래스 이름, 실행한 명령과 결과, MR/PR 번호가 대화에 있으면 그대로 적는다)",
    "## 원인·발견\n(확정된 원인과 알아낸 사실. 항목 끝에 근거가 확인된 것은 '(확인됨)', 추측은 '(추정)', 확인하지 못한 것은 '(미확인)'이라고 표시한다. 파일과 줄 번호가 대화에 있으면 함께 적는다)",
    "## 결정\n(사용자가 정한 방향, 선호, 정정)",
    "## 다음 할 일\n(남은 작업과 아직 확인하지 못한 것을 '- [ ] ' 체크박스 항목으로 쓴다. 이 세션을 이어받는 사람이 바로 할 수 있는 일부터)",
    "규칙: 대화에 없는 내용은 만들지 않는다. 비밀번호, 토큰, API 키 값은 쓰지 않는다. 같은 내용을 반복하지 않는다. 인사말, 설명, 코드블록으로 감싸기 같은 형식 밖의 글은 쓰지 않는다.",
    "",
    "=== 대화 기록 ===",
    "",
  ].join("\n"),
  "zh-CN": [
    "你要阅读开发者与 AI 编程工具（omp、pi、Claude Code 等）之间一次会话的记录，写出一份工作摘要，方便 AI 智能体和人以后检索并接着做。",
    "必须用简体中文书写。代码、文件路径、命令和专有名词保持原样。",
    "按此顺序、用这些写法使用下面 7 个标题，不要改成其他语言，也不要省略。没有内容时写“无”。",
    "## 摘要\n（用一句话说明这次会话做了什么。下一行写以下之一：“状态：已完成”、“状态：进行中”、“状态：搁置”、“状态：仅调研”）",
    "## 关键词\n（用逗号分隔的检索词：issue 编号、仓库、功能名称、错误信息、主要文件名；只写记录中出现的）",
    "## 事项\n（原样保留 issue 编号、分支和仓库名）",
    "## 已完成\n（4 到 10 条：做了什么、做到哪一步。记录中出现的提交哈希、修改的文件和类名、执行的命令及结果、MR/PR 编号照写）",
    "## 原因与发现\n（已确认的原因和了解到的事实。每条末尾：有依据的写“（已确认）”，推测写“（推测）”，未核实的写“（未核实）”。记录中有文件和行号时一并写出）",
    "## 决定\n（用户给出的方向、偏好和更正）",
    "## 下一步\n（剩余工作和尚未核实的事项，用“- [ ] ”复选框条目书写。先写接手的人可以马上做的事）",
    "规则：不要编造记录中没有的内容。不要写密码、令牌或 API 密钥的值。不要重复同样的内容。不要写格式之外的问候、说明或用代码块包裹。",
    "",
    "=== 会话记录 ===",
    "",
  ].join("\n"),
};

const REPAIR_NOTES: Record<Language, string> = {
  en: "\n\n[Note] The previous answer did not follow the format. Write it again in English with exactly these 7 headings, spelled as given: ",
  ko: "\n\n[주의] 이전 답은 형식이 맞지 않았다. 한국어로, 제목은 다음 7개를 이 표기 그대로 써서 다시 작성하라: ",
  "zh-CN": "\n\n[注意] 上一次的回答格式不符。请用简体中文重写，标题必须是以下 7 个，写法保持一致：",
};

const FOREIGN_NOTES: Record<Language, string> = {
  en: "\n\n[Note] The previous answer mixed in Chinese, Japanese or Korean text. Write it again in English only. Keep code, paths and commands as they are.",
  ko: "\n\n[주의] 이전 답에 중국어(한자)가 섞여 있었다. 한자와 중국어 문장 없이 한국어로만 다시 작성하라. 코드, 경로, 명령어는 원문 그대로 둔다.",
  "zh-CN": "\n\n[注意] 上一次的回答夹杂了韩文或日文。请只用简体中文重写。代码、路径和命令保持原样。",
};

/** The summary prompt in the configured language; the transcript follows it directly. */
export function worklogPrompt(language: Language): string {
  return PROMPTS[language] ?? PROMPTS.en;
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
  return { foreign: han + hangul + kana, native: count(text, LATIN) };
}

/** Share of letters in a script foreign to the summary language (Chinese in a Korean summary, Korean in a Chinese one); a model that slips has many. */
export function foreignScriptRatio(text: string, language: Language): number {
  const { foreign, native } = scriptCounts(text, language);
  return foreign + native === 0 ? 0 : foreign / (foreign + native);
}

/** Problems of one answer: missing headings, plus one when foreign-script text slipped in (more than 3% of the letters and at least 6 of them). */
function defects(text: string, language: Language): number {
  const isMixed = scriptCounts(text, language).foreign >= 6 && foreignScriptRatio(text, language) > 0.03;
  return HEADINGS[language].filter((heading) => !text.includes(heading)).length + (isMixed ? 1 : 0);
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
    const second = await summarize(input + REPAIR_NOTES[language] + HEADINGS[language].join(", ") + (isMixed ? FOREIGN_NOTES[language] : ""), (model) => (secondModel = model));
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
        { prompt: worklogPrompt(config.language) + input, timeoutMs: config.summarize.timeoutSeconds * 1000 },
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
