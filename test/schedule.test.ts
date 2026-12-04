// Maintenance schedule: next slot in local time, one fire per slot, no catch-up, live config changes.

import { describe, expect, test } from "bun:test";
import { MaintenanceScheduler, nextRunAt, previousRunAt } from "../src/maintenance/schedule.ts";

const weekdays = { enabled: true, days: ["mon", "tue", "wed", "thu", "fri"], times: ["12:00", "17:20"] };
/** 2026-12-04 is a Friday. */
const at = (day: number, hour: number, minute: number, second = 0) => new Date(2026, 11, day, hour, minute, second);

describe("nextRunAt", () => {
  test("later today, next time, skips the weekend", () => {
    expect(nextRunAt(weekdays, at(4, 9, 0))).toEqual(at(4, 12, 0));
    expect(nextRunAt(weekdays, at(4, 12, 0))).toEqual(at(4, 17, 20));
    expect(nextRunAt(weekdays, at(4, 17, 20))).toEqual(at(7, 12, 0));
    expect(nextRunAt(weekdays, at(5, 10, 0))).toEqual(at(7, 12, 0));
  });

  test("times out of order and odd case are accepted; invalid entries are ignored", () => {
    const s = { enabled: true, days: ["SAT", "xyz"], times: ["17:20", "bad", "25:00", "8:05"] };
    expect(nextRunAt(s, at(4, 9, 0))).toEqual(at(5, 8, 5));
    expect(nextRunAt(s, at(5, 9, 0))).toEqual(at(5, 17, 20));
  });

  test("disabled or empty schedule has no next run", () => {
    expect(nextRunAt({ ...weekdays, enabled: false }, at(4, 9, 0))).toBeNull();
    expect(nextRunAt({ ...weekdays, days: [] }, at(4, 9, 0))).toBeNull();
    expect(nextRunAt({ ...weekdays, times: [] }, at(4, 9, 0))).toBeNull();
  });

  test("previousRunAt finds the latest slot at or before", () => {
    expect(previousRunAt(weekdays, at(4, 12, 0))).toEqual(at(4, 12, 0));
    expect(previousRunAt(weekdays, at(7, 9, 0))).toEqual(at(4, 17, 20));
  });
});

describe("MaintenanceScheduler", () => {
  function setup(start: Date, schedule = weekdays) {
    let now = start;
    let current = schedule;
    let fired = 0;
    const scheduler = new MaintenanceScheduler(() => current, () => fired++, { now: () => now });
    return {
      scheduler,
      set: (d: Date) => (now = d),
      setSchedule: (s: typeof weekdays) => (current = s),
      fired: () => fired,
    };
  }

  test("fires once per slot inside the window", () => {
    const t = setup(at(4, 11, 59, 40));
    t.scheduler.tick();
    expect(t.fired()).toBe(0);
    t.set(at(4, 12, 0, 0));
    t.scheduler.tick();
    t.set(at(4, 12, 0, 20));
    t.scheduler.tick();
    t.set(at(4, 12, 1, 50));
    t.scheduler.tick();
    expect(t.fired()).toBe(1);
    t.set(at(4, 17, 20, 30));
    t.scheduler.tick();
    expect(t.fired()).toBe(2);
  });

  test("a slot missed by more than the window is not caught up", () => {
    const t = setup(at(4, 12, 2, 0));
    t.scheduler.tick();
    t.set(at(4, 15, 0));
    t.scheduler.tick();
    expect(t.fired()).toBe(0);
  });

  test("schedule changes apply on the next tick", () => {
    const t = setup(at(4, 13, 0, 10));
    t.scheduler.tick();
    expect(t.fired()).toBe(0);
    t.setSchedule({ ...weekdays, times: ["13:00"] });
    expect(t.scheduler.nextRunAt()).toEqual(at(7, 13, 0));
    t.scheduler.tick();
    expect(t.fired()).toBe(1);
    t.setSchedule({ ...weekdays, enabled: false });
    expect(t.scheduler.nextRunAt()).toBeNull();
  });

  test("a throwing onFire does not stop later slots", () => {
    let now = at(4, 12, 0, 5);
    let calls = 0;
    const scheduler = new MaintenanceScheduler(() => weekdays, () => {
      calls++;
      throw new Error("boom");
    }, { now: () => now });
    scheduler.tick();
    now = at(4, 17, 20, 5);
    scheduler.tick();
    expect(calls).toBe(2);
  });

  test("start ticks on the interval and stop ends it", async () => {
    let fired = 0;
    const scheduler = new MaintenanceScheduler(() => weekdays, () => fired++, { now: () => at(4, 12, 0, 1), tickMs: 5 });
    scheduler.start();
    await Bun.sleep(30);
    scheduler.stop();
    expect(fired).toBe(1);
  });
});
