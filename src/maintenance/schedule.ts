// Maintenance schedule: days of the week and HH:MM times in local time, checked by a ticking timer while gbrain-dock serve runs.

import type { AppConfig } from "../core/config.ts";

type Schedule = AppConfig["schedule"];

const DAY_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** A slot this long past its time still fires on time. */
export const FIRE_WINDOW_MS = 2 * 60_000;
/** A missed slot is caught up this long after it (a laptop that slept through the noon run), only when an earlier run is on record. */
export const CATCH_UP_MS = 12 * 60 * 60_000;

function parseSchedule(schedule: Schedule): { days: Set<number>; times: [number, number][] } | null {
  if (!schedule.enabled) return null;
  const days = new Set<number>();
  for (const day of schedule.days) {
    const index = DAY_INDEX[day.trim().toLowerCase().slice(0, 3)];
    if (index !== undefined) days.add(index);
  }
  const times: [number, number][] = [];
  for (const time of schedule.times) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
    if (!match) continue;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 24 && minute < 60) times.push([hour, minute]);
  }
  times.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return days.size && times.length ? { days, times } : null;
}

/** Slots of the day `offset` days from `base`, in time order. */
function slotsOfDay(parsed: { days: Set<number>; times: [number, number][] }, base: Date, offset: number): Date[] {
  const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
  if (!parsed.days.has(day.getDay())) return [];
  return parsed.times.map(([hour, minute]) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0));
}

/** First slot strictly after `after`; null when the schedule is off or has no valid day or time. */
export function nextRunAt(schedule: Schedule, after: Date): Date | null {
  const parsed = parseSchedule(schedule);
  if (!parsed) return null;
  for (let offset = 0; offset <= 7; offset++) {
    for (const slot of slotsOfDay(parsed, after, offset)) if (slot.getTime() > after.getTime()) return slot;
  }
  return null;
}

/** Latest slot at or before `at`; null when there is none within a week. */
export function previousRunAt(schedule: Schedule, at: Date): Date | null {
  const parsed = parseSchedule(schedule);
  if (!parsed) return null;
  for (let offset = 0; offset >= -7; offset--) {
    const slots = slotsOfDay(parsed, at, offset).reverse();
    for (const slot of slots) if (slot.getTime() <= at.getTime()) return slot;
  }
  return null;
}

/** Fires onFire once per slot, within FIRE_WINDOW_MS of the slot, or later once when the slot was missed. The schedule is re-read on every tick. */
export class MaintenanceScheduler {
  private readonly now: () => Date;
  private readonly tickMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastFiredSlot: number | null = null;
  private readonly lastRunAt: (() => Date | null) | undefined;

  constructor(
    private readonly getSchedule: () => Schedule,
    private readonly onFire: () => void,
    opts: { now?: () => Date; tickMs?: number; lastRunAt?: () => Date | null } = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.tickMs = opts.tickMs ?? 20_000;
    this.lastRunAt = opts.lastRunAt;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.tickMs);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  nextRunAt(): Date | null {
    return nextRunAt(this.getSchedule(), this.now());
  }

  /** One check; start() calls it on every interval. Public so tests can drive the clock. */
  tick(): void {
    const now = this.now();
    let slot: Date | null;
    try {
      slot = previousRunAt(this.getSchedule(), now);
    } catch {
      // A config read failing mid-edit: try again on the next tick.
      return;
    }
    if (!slot) return;
    const slotTime = slot.getTime();
    const age = now.getTime() - slotTime;
    // A run that started at or after the slot (before a restart, or by hand) already served it.
    const lastRun = this.lastRunAt?.() ?? null;
    const isServed = lastRun !== null && lastRun.getTime() >= slotTime;
    const isFresh = age < FIRE_WINDOW_MS && !isServed;
    // A PC that was off or asleep at the slot runs it once when it is up again: the slot is recent and no run started after it.
    const isMissed = !isFresh && !isServed && age < CATCH_UP_MS && lastRun !== null;
    if ((!isFresh && !isMissed) || slotTime === this.lastFiredSlot) return;
    this.lastFiredSlot = slotTime;
    try {
      this.onFire();
    } catch {
      // onFire only queues a run; a throw there must not stop later slots from firing.
    }
  }
}
