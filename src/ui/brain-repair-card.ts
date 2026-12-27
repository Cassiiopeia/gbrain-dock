// The dashboard card for a copied brain that still writes into the folder it was copied from.

import { m } from "../core/i18n.ts";
import type { RepairRecord } from "../onboarding/brain-repair-record.ts";
import type { BrainRepairCard } from "./types-backup.ts";

const button = (id: BrainRepairCard["buttons"][number]["id"], key: string) => ({ id, label: m(`brainRepair.${key}`) });

export function brainRepairCard(record: RepairRecord): BrainRepairCard | null {
  const { phase } = record;
  if (phase === "none" || record.isDismissed) return null;
  const counts = { files: 0, differ: 0, onlyOld: 0, stale: 0, ...record.counts };
  const away = record.hasUnreachable ? m("brainRepair.unreachable") : null;
  const keptIn = record.kept ? m("brainRepair.kept", { kept: record.kept }) : null;
  const card = (lines: (string | null)[], buttons: BrainRepairCard["buttons"]): BrainRepairCard => ({ title: m(`brainRepair.title.${phase}`), lines: lines.filter((line): line is string => !!line), buttons, isError: phase === "failed" || phase === "putBackFailed", isRunning: phase === "running" });
  const cause = record.reason ? m("brainRepair.cause", { reason: record.reason }) : null;
  const retry = [button("run", "retry"), button("later", "later")];
  if (phase === "running") return card([m(`brainRepair.step.${record.step ?? "backup"}`), m("brainRepair.oldRead")], []);
  if (phase === "failed") return card([m("brainRepair.asBefore"), cause, keptIn], retry);
  if (phase === "putBackFailed") return card([m("brainRepair.putBack", { backup: record.backup ?? "" }), cause], [button("put-back", "back")]);
  if (phase === "done") return card([m("brainRepair.done", { ...counts, kept: record.kept ?? "" }), m("brainRepair.oldSame"), counts.stale ? m("brainRepair.staleDone", { stale: counts.stale }) : null, away], [button("dismiss", "close")]);
  const sources = (record.sources ?? []).map((source) => m("brainRepair.source", { source: source.id, from: source.from, to: source.to }));
  // Not counted yet: the card follows the count by itself
  if (!record.counts && !record.reason) return { ...card([...sources, m("brainRepair.counting")], [button("later", "later")]), isRunning: true };
  if (!record.counts) return card([...sources, cause, m("brainRepair.oldRead")], [button("run", "run"), button("later", "later")]);
  return card(
    [...sources, m("brainRepair.plan", { files: counts.files }), counts.differ ? m("brainRepair.differ", { differ: counts.differ }) : null, counts.onlyOld ? m("brainRepair.onlyOld", { onlyOld: counts.onlyOld }) : null, counts.stale ? m("brainRepair.stale", { stale: counts.stale }) : null, away, m("brainRepair.oldRead")],
    [button("run", "run"), button("later", "later")],
  );
}
