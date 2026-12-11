// Masking for what leaves the PC in a support export: the generic secret shapes (redact.ts), the secret values this
// app stores, and the user's home / install paths (they carry the Windows user name).

import type { Ctx } from "../core/context.ts";
import { redactText } from "../core/redact.ts";

export const HOME_MASK = "%USERPROFILE%";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A regex matching a path in every spelling a log can hold: either slash, or a JSON-escaped backslash. */
function pathPattern(path: string): RegExp | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  if (trimmed.length < 4) return null;
  const pieces = trimmed.split(/[\\/]+/).filter(Boolean).map(escapeRegExp);
  const drive = /^[A-Za-z]:$/.test(trimmed.split(/[\\/]+/)[0]);
  return new RegExp(`${drive ? "" : "[\\\\/]"}${pieces.join("(?:\\\\\\\\|[\\\\/])")}`, "gi");
}

export type Masker = (text: string) => string;

/** `secrets`: stored secret values (api key, tokens) found literally in the text are replaced even without a key name next to them. */
export function makeMasker(ctx: Pick<Ctx, "home" | "installDir" | "stateDir">, secrets: (string | null | undefined)[] = []): Masker {
  const known = secrets.filter((value): value is string => !!value && value.length >= 6);
  const own = [ctx.home, ctx.installDir].map(pathPattern).filter((pattern): pattern is RegExp => pattern !== null);
  // Other users' folders and a home we were not given (a copied log): C:\Users\<name>, /Users/<name>, /home/<name>.
  const profile = /(?:[A-Za-z]:(?:\\\\|[\\/])+|[\\/])(?:Users|home)(?:\\\\|[\\/])+(?:[^\\/"'`:;,)\]]+?(?=\\\\|[\\/])|[^\\/\s"'`:;,)\]]+)/gi;
  return (text) => {
    let out = redactText(text, known);
    for (const pattern of own) out = out.replace(pattern, HOME_MASK);
    return out.replace(profile, HOME_MASK);
  };
}
