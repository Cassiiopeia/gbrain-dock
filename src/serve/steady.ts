// One failed probe is not a verdict: while the machine is busy a check can time out although the service works.
// Steady keeps showing the last good answer until FAILS_BEFORE_DOWN probes failed in a row, and writes one
// `[health]` line for every change (which probe, why, how long it took) so a flicker can be traced afterwards.

export const FAILS_BEFORE_DOWN = 2;

interface Entry {
  /** null until the first probe. */
  isUp: boolean | null;
  fails: number;
  lastGood: unknown;
}

export class Steady {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly log: (line: string, level?: "ERROR") => void = () => {}) {}

  /** Drops what was seen of `name`, so its next failure shows at once. */
  forget(name: string): void {
    this.entries.delete(name);
  }

  /**
   * `found` is what one probe of `name` returned and `isOk` whether that is good. The result is what to show:
   * `found`, or the last good one while a failure after a good state is not yet confirmed (`isHeld`).
   */
  hold<T>(name: string, found: T, isOk: boolean, why: string, ms: number): { shown: T; isHeld: boolean } {
    const entry = this.entries.get(name) ?? { isUp: null, fails: 0, lastGood: undefined };
    this.entries.set(name, entry);
    if (isOk) {
      if (entry.isUp === false) this.log(`${name} down -> ok (${ms} ms)`);
      Object.assign(entry, { isUp: true, fails: 0, lastGood: found });
      return { shown: found, isHeld: false };
    }
    entry.fails += 1;
    if (entry.isUp === true && entry.fails < FAILS_BEFORE_DOWN) {
      this.log(`${name} probe failed ${entry.fails}/${FAILS_BEFORE_DOWN}: ${why} (${ms} ms); still shown as ok`);
      return { shown: entry.lastGood as T, isHeld: true };
    }
    if (entry.isUp !== false) this.log(`${name} ${entry.isUp === null ? "first probe" : "ok ->"} down: ${why} (${ms} ms, ${entry.fails} in a row)`, "ERROR"); // why is a translated sentence, so its words cannot give the level
    entry.isUp = false;
    return { shown: found, isHeld: false };
  }
}
