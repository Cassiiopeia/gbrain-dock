// `uninstall --text`: the plan (or what was done) as a list a person reads before answering, for the one-line macOS script.

import { m } from "../core/i18n.ts";

interface UninstallData {
  plan?: { deletes?: { label: string; path: string | null }[]; backup?: { dir: string; isNeeded: boolean } };
  keeps?: string[];
  problems?: string[];
}

const section = (title: string, lines: readonly string[]) => (lines.length ? [title, ...lines.map((line) => `  - ${line}`), ""] : []);

export function uninstallText(result: { ok: boolean; code: string; data?: unknown; error?: { message: string } }): string {
  if (!result.ok) return result.error?.message ?? result.code;
  const data = (result.data ?? {}) as UninstallData;
  const deletes = (data.plan?.deletes ?? []).map((item) => (item.path ? `${item.label}: ${item.path}` : item.label));
  const backup = data.plan?.backup;
  return [
    ...section(m(result.code === "plan" ? "uninstall.text.willDelete" : "uninstall.text.deleted"), deletes),
    ...section(m("uninstall.text.keeps"), data.keeps ?? []),
    ...(backup?.isNeeded ? [m("uninstall.text.backup", { dir: backup.dir }), ""] : []),
    ...section(m("uninstall.text.problems"), data.problems ?? []),
  ].join("\n").trimEnd();
}
