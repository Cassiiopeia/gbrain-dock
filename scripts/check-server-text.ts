// A sentence of the server must reach a screen in the person's language. Two things fail here:
//  - assets/ui prints a text field of a server answer that is neither given to saidReason (which says the server's
//    reason code) nor on the reviewed list below;
//  - a reason code the server can send has no text in one of the screen languages.
// It does not judge whether a sentence "looks English": data and other programs' words are on the list with a reason.
// Not seen: a field under another name, a field read through a variable or destructuring, and a listed field whose
// server side starts sending an untranslated sentence.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REASON_CODES } from "../src/core/reason-codes.ts";
import { UI_TEXT_READS } from "./ui-text-reads.ts";

const root = join(import.meta.dir, "..");
const TEXT_FIELD = /(?<![\w.$])((?:[A-Za-z_$][\w$]*\??\.)+)(reason|detail|note|notes|hint|summary|warnings|manual|problem|autoHold|lastCheckError|statusError|lastError|error|message)\b(?![\w$(])/g;
/** Only asked whether it is there, or compared: nothing is printed. */
const TEST_ONLY = /^\s*(?:&&|\|\||===|!==|\?(?![.?])|\)\s*(?:\{|return|continue|&&|\|\||\?(?![.?])))/;
/** A thrown error of this page's own request, already worded for the screen (failure-line.ts, #748). */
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

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
