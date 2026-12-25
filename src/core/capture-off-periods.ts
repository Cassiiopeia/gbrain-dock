// When saving conversations was switched off, in <stateDir>/capture-off-periods.json. The omp and pi extensions read it
// at every save, and the past-conversation import counts what falls inside.

import { join } from "node:path";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";

/** An open period (to: null) means saving is off now. */
export interface OffPeriod {
  from: string;
  to: string | null;
}

export const captureOffPeriodsPath = (stateDir: string) => join(stateDir, "capture-off-periods.json");

/** Which turns of each session are saved (written by the app and by the omp/pi extensions). */
export const savedTurnsDir = (stateDir: string) => join(stateDir, "saved-turns");

export function readCaptureOffPeriods(stateDir: string): OffPeriod[] {
  const read = readJsonObject(captureOffPeriodsPath(stateDir));
  return read.state === "ok" && Array.isArray(read.value.periods) ? (read.value.periods as OffPeriod[]) : [];
}

/** Opens or closes a period when the switch differs from what is recorded. */
export function recordCaptureSwitch(stateDir: string, isOn: boolean, now: Date = new Date()): void {
  const periods = readCaptureOffPeriods(stateDir);
  const open = periods.find((period) => !period.to);
  if (isOn !== Boolean(open)) return;
  if (open) open.to = now.toISOString();
  else periods.push({ from: now.toISOString(), to: null });
  writeJsonAtomic(captureOffPeriodsPath(stateDir), { periods }, { indent: 0 });
}
