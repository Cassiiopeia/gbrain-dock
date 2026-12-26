// Fails `bun run typecheck` when assets/ui prints a server text field that is neither said from its reason code nor on
// the reviewed list, when a reason code lacks a text in a screen language, or when a ko, ja or zh-CN value holds an
// English sentence (a run of lower-case words; a shorter run or capitalised words pass).
// Not seen: another field name, a read through a variable or destructuring, a listed field whose server side changes.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REASON_CODES } from "../src/core/reason-codes.ts";
import { UI_TEXT_READS } from "./ui-text-reads.ts";

const root = join(import.meta.dir, "..");
const TEXT_FIELD = /(?<![\w.$])((?:[A-Za-z_$][\w$]*\??\.)+)(reason|detail|note|notes|hint|summary|warnings|manual|problem|autoHold|lastCheckError|statusError|lastError|error|message)\b(?![\w$(])/g;
/** Only asked whether it is there, or compared: nothing is printed. */
const TEST_ONLY = /^\s*(?:&&|\|\||===|!==|\?(?![.?])|\)\s*(?:\{|return|continue|&&|\|\||\?(?![.?])))/;
/** A thrown error of this page's own request, already worded for the screen (failure-line.ts). */
const THROWN = /^(?:error|err|e)\.message$/;

/** Blanks comments, plain string literals and the arguments of saidReason, keeping line numbers. */
function readable(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  let out = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/gm, blank);
  for (let from = 0; (from = out.indexOf("saidReason(", from)) !== -1; from++) {
    const start = from + "saidReason(".length;
    let depth = 1;
    let end = start;
    for (; end < out.length && depth; end++) depth += out[end] === "(" ? 1 : out[end] === ")" ? -1 : 0;
    out = out.slice(0, start) + blank(out.slice(start, end - 1)) + out.slice(end - 1);
  }
  return out;
}

const problems: string[] = [];
const seen = new Set<string>();
/** Why a field may be printed as it is. A group outside these (an "open" or "todo" one) has no reason, so it fails. */
const REASONS = ["server", "code", "raw", "page", "data", "command"];
for (const group of Object.keys(UI_TEXT_READS)) if (!REASONS.includes(group)) problems.push(`scripts/ui-text-reads.ts has the group "${group}": only ${REASONS.join(", ")} give a reason to print a field as it is`);
for (const file of new Bun.Glob("assets/ui/**/*.js").scanSync({ cwd: root })) {
  const name = file.replaceAll("\\", "/");
  const text = readable(readFileSync(join(root, file), "utf8"));
  for (const match of text.matchAll(TEXT_FIELD)) {
    const read = `${match[1]}${match[2]}`.replaceAll("?.", ".");
    if (THROWN.test(read) || TEST_ONLY.test(text.slice(match.index + match[0].length, match.index + match[0].length + 40))) continue;
    seen.add(read);
    if (!Object.values(UI_TEXT_READS).some((reads) => reads.includes(read))) problems.push(`${name}:${text.slice(0, match.index).split("\n").length} prints ${read}: say a reason code with saidReason, or list it in scripts/ui-text-reads.ts with its reason`);
  }
}
for (const read of Object.values(UI_TEXT_READS).flat()) if (!seen.has(read)) problems.push(`scripts/ui-text-reads.ts lists ${read}, which assets/ui no longer prints`);

for (const lang of ["en", "ko", "ja", "zh-CN"]) {
  const strings = JSON.parse(readFileSync(join(root, "assets/ui/locales", `${lang}.json`), "utf8"));
  for (const code of REASON_CODES) if (!strings[`reason.${code}`]) problems.push(`assets/ui/locales/${lang}.json has no "reason.${code}"`);
}

/** A translated value holds no English sentence: four or more plain lower-case words in a row, outside code, URLs and
 *  {parameters}. A real exception is listed as "folder/language/key" with the reason it stays English. */
const ENGLISH_RUN = /(?<![\w./\\:=<>-])[a-z]+(?: [a-z]+){3,}(?![\w/\\=<>-]|\.\w)/;
const ENGLISH_ALLOWED: Record<string, string> = {};
const englishSeen = new Set<string>();
for (const folder of ["assets/ui/locales", "src/locales"]) {
  for (const lang of ["ko", "ja", "zh-CN"]) {
    const strings: Record<string, string> = JSON.parse(readFileSync(join(root, folder, `${lang}.json`), "utf8"));
    for (const [key, value] of Object.entries(strings)) {
      const run = value.replace(/`[^`]*`|https?:\/\/[\x21-\x7e]+|\{\w+\}/g, " | ").match(ENGLISH_RUN);
      if (!run) continue;
      const id = `${folder}/${lang}/${key}`;
      englishSeen.add(id);
      if (!ENGLISH_ALLOWED[id]) problems.push(`${folder}/${lang}.json "${key}" holds an English sentence ("${run[0]}"): translate it, or list ${id} in ENGLISH_ALLOWED with its reason`);
    }
  }
}
for (const id of Object.keys(ENGLISH_ALLOWED)) if (!englishSeen.has(id)) problems.push(`ENGLISH_ALLOWED lists ${id}, which holds no English sentence any more`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
