// The dashboard card for a copied brain that still writes into the folder it was copied from.

import { join } from "node:path";
import { m } from "../core/i18n.ts";
import { brainFolderOf, repairMinutes } from "../onboarding/brain-repair-find.ts";
import { DIFFER_LIST_FILE, NAMES_SHOWN, SAVED_FOLDER, UNFINISHED_FOLDER, type RepairCheck, type RepairRecord } from "../onboarding/brain-repair-record.ts";
import type { BrainRepairCard } from "./types-backup.ts";

/** The first few pages by name, then how many more there are. */
function namesLine(names: string[] | undefined, total = names?.length ?? 0): string | null {
  if (!names?.length) return null;
  const more = total - Math.min(names.length, NAMES_SHOWN);
  return [m("brainRepair.names", { names: names.slice(0, NAMES_SHOWN).join(", ") }), more > 0 ? m("brainRepair.more", { more }) : null].filter(Boolean).join(" ");
}

/** The brain folder that was copied from, or else the source folder in it. */
function oldFolder(record: RepairRecord): string | null {
  const from = record.sources?.[0]?.from;
  return from ? (brainFolderOf(from)?.original ?? from) : null;
}

/** What gbrain says is long and in English: one plain sentence here, what it said is in the log. */
function causeLine(reason: string): string {
  // A failed put-back adds its own reason after the first one
  const lines = reason.split(" · ").map((part) => {
    if (part.includes("inode or birth time")) return m("brainRepair.causeRestored");
    return / exited \d+/.test(part) ? m("brainRepair.causeGbrain") : m("brainRepair.cause", { reason: part });
  });
  return [...new Set(lines)].join(" ");
}

const button = (id: BrainRepairCard["buttons"][number]["id"], key: string) => ({ id, label: m(`brainRepair.${key}`) });

export function brainRepairCard(record: RepairRecord & { check?: RepairCheck | null }, isAsking = false): BrainRepairCard | null {
  const { phase } = record;
  if (phase === "none" || record.isDismissed) return null;
  const counts = { files: 0, differ: 0, onlyOld: 0, stale: 0, links: 0, ...record.counts };
  const away = record.hasUnreachable ? m("brainRepair.unreachable") : null;
  const keptIn = record.kept ? m("brainRepair.kept", { kept: record.kept }) : null;
  const card = (lines: (string | null)[], buttons: BrainRepairCard["buttons"]): BrainRepairCard => ({ title: m(`brainRepair.title.${phase}`), lines: lines.filter((line): line is string => !!line), buttons, isError: phase === "failed" || phase === "putBackFailed", isRunning: phase === "running" });
  const cause = record.reason ? causeLine(record.reason) : null;
  const retry = [button("check", "retry"), button("later", "later")];
  const refused = record.refused ? m(`brainRepair.refused.${record.refused}`, { folder: record.goneFrom ?? "" }) : null;
  const gone = record.goneFrom ? m("brainRepair.gone", { folder: record.goneFrom }) : null;
  // A drive that is not connected has not lost the folder: only what to do is said
  if (refused && phase === "found") return card([record.refused === "notConnected" ? null : gone, refused], [button("later", "later")]);
  if (isAsking && record.check && (phase === "found" || phase === "failed")) return asking(record.check, card, record.goneFrom);
  if (phase === "running") return card([m(`brainRepair.step.${record.step ?? "backup"}`), record.progress ? m("brainRepair.progress", { done: record.progress.done.toLocaleString(), total: record.progress.total.toLocaleString() }) : null, record.goneFrom ? null : m("brainRepair.oldRead")], []);
  if (phase === "failed") return card([m("brainRepair.asBefore"), cause, record.saved ? m("brainRepair.savedDuring", { saved: record.saved, folder: join(record.kept!, SAVED_FOLDER) }) : null, record.isSavedUnknown ? m("brainRepair.savedUnknown", { folder: join(record.kept!, UNFINISHED_FOLDER) }) : null, keptIn, record.left ? m("brainRepair.left", { left: record.left, folder: record.made?.container ?? "" }) : null], retry);
  if (phase === "putBackFailed") return card([m("brainRepair.putBack", { backup: record.backup ?? "" }), cause], [button("put-back", "back")]);
  if (phase === "done") return card([m("brainRepair.done", { ...counts, kept: record.kept ?? "" }), record.left ? m("brainRepair.left", { left: record.left, folder: record.made?.container ?? "" }) : null, namesLine(record.differNames, record.differTotal), record.differTotal ? m("brainRepair.list", { file: join(record.kept!, DIFFER_LIST_FILE) }) : null, record.goneFrom ? null : m("brainRepair.oldSame", { folder: oldFolder(record) ?? m("brainRepair.oldPlace") }), counts.links ? m("brainRepair.links", { links: counts.links }) : null, counts.stale ? m("brainRepair.staleDone", { stale: counts.stale }) : null, away], [button("dismiss", "close")]);
  if (gone) return card([gone, m("brainRepair.temporary", { folder: record.goneFrom! }), away], [button("check", "run"), button("later", "later")]);
  const sources = (record.sources ?? []).map((source) => m("brainRepair.source", { source: source.id, from: source.from, to: source.to }));
  return card([...sources, away], [button("check", "run"), button("later", "later")]);
}

/** After the first press: counting, then what would change and how long it takes, to go on or not. */
function asking(check: RepairCheck, card: (lines: (string | null)[], buttons: BrainRepairCard["buttons"]) => BrainRepairCard, goneFrom?: string): BrainRepairCard {
  const cancel = button("cancel", "cancel");
  if (check.isCounting) return { ...card([m("brainRepair.counting")], [cancel]), isRunning: true };
  if (!check.counts) return card([causeLine(check.reason ?? "")], [button("check", "retry"), cancel]);
  const { counts } = check;
  const minutes = repairMinutes(check.pages ?? 0);
  return card(
    [
      goneFrom ? m("brainRepair.gonePlan") : m("brainRepair.plan", { files: counts.files }),
      counts.differ ? m("brainRepair.differ", { differ: counts.differ }) : null,
      namesLine(check.names),
      check.names?.length ? m("brainRepair.listLater") : null,
      counts.onlyOld ? m("brainRepair.onlyOld", { onlyOld: counts.onlyOld }) : null,
      counts.stale ? m("brainRepair.stale", { stale: counts.stale }) : null,
      counts.links ? m("brainRepair.links", { links: counts.links }) : null,
      minutes ? m("brainRepair.minutes", { minutes }) : m("brainRepair.underMinute"),
      goneFrom ? m("brainRepair.temporary", { folder: goneFrom }) : m("brainRepair.oldRead"),
      check.isOldAway ? m("brainRepair.oldAway") : null,
    ],
    [button("run", "goOn"), cancel],
  );
}
