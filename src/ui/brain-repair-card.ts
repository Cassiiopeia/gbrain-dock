// The dashboard card for a copied brain that still writes into the folder it was copied from.

import { m } from "../core/i18n.ts";
import { repairMinutes } from "../onboarding/brain-repair-find.ts";
import type { RepairCheck, RepairRecord } from "../onboarding/brain-repair-record.ts";
import type { BrainRepairCard } from "./types-backup.ts";

const button = (id: BrainRepairCard["buttons"][number]["id"], key: string) => ({ id, label: m(`brainRepair.${key}`) });

export function brainRepairCard(record: RepairRecord & { check?: RepairCheck | null }, isAsking = false): BrainRepairCard | null {
  const { phase } = record;
  if (phase === "none" || record.isDismissed) return null;
  const counts = { files: 0, differ: 0, onlyOld: 0, stale: 0, ...record.counts };
  const away = record.hasUnreachable ? m("brainRepair.unreachable") : null;
  const keptIn = record.kept ? m("brainRepair.kept", { kept: record.kept }) : null;
  const card = (lines: (string | null)[], buttons: BrainRepairCard["buttons"]): BrainRepairCard => ({ title: m(`brainRepair.title.${phase}`), lines: lines.filter((line): line is string => !!line), buttons, isError: phase === "failed" || phase === "putBackFailed", isRunning: phase === "running" });
  const cause = record.reason ? m("brainRepair.cause", { reason: record.reason }) : null;
  const retry = [button("check", "retry"), button("later", "later")];
  if (isAsking && record.check && (phase === "found" || phase === "failed")) return asking(record.check, card);
  if (phase === "running") return card([m(`brainRepair.step.${record.step ?? "backup"}`), record.progress ? m("brainRepair.progress", { done: record.progress.done.toLocaleString(), total: record.progress.total.toLocaleString() }) : null, m("brainRepair.oldRead")], []);
  if (phase === "failed") return card([m("brainRepair.asBefore"), cause, keptIn], retry);
  if (phase === "putBackFailed") return card([m("brainRepair.putBack", { backup: record.backup ?? "" }), cause], [button("put-back", "back")]);
  if (phase === "done") return card([m("brainRepair.done", { ...counts, kept: record.kept ?? "" }), m("brainRepair.oldSame"), counts.stale ? m("brainRepair.staleDone", { stale: counts.stale }) : null, away], [button("dismiss", "close")]);
  const sources = (record.sources ?? []).map((source) => m("brainRepair.source", { source: source.id, from: source.from, to: source.to }));
  return card([...sources, away], [button("check", "run"), button("later", "later")]);
}

/** After the first press: counting, then what would change and how long it takes, to go on or not. */
function asking(check: RepairCheck, card: (lines: (string | null)[], buttons: BrainRepairCard["buttons"]) => BrainRepairCard): BrainRepairCard {
  const cancel = button("cancel", "cancel");
  if (check.isCounting) return { ...card([m("brainRepair.counting")], [cancel]), isRunning: true };
  if (!check.counts) return card([m("brainRepair.cause", { reason: check.reason ?? "" })], [button("check", "retry"), cancel]);
  const { counts } = check;
  const minutes = repairMinutes(check.pages ?? 0);
  return card(
    [
      m("brainRepair.plan", { files: counts.files }),
      counts.differ ? m("brainRepair.differ", { differ: counts.differ }) : null,
      counts.onlyOld ? m("brainRepair.onlyOld", { onlyOld: counts.onlyOld }) : null,
      counts.stale ? m("brainRepair.stale", { stale: counts.stale }) : null,
      minutes ? m("brainRepair.minutes", { minutes }) : m("brainRepair.underMinute"),
      m("brainRepair.oldRead"),
    ],
    [button("run", "goOn"), cancel],
  );
}
