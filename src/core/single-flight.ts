// A guard for work that starts after an await: the "is one already running?" check and the state change that answers it
// are split by the await, so two starts (a timer and a click) can both pass the check. The first caller holds the guard
// until its start finishes; any other caller gets `busy()` thrown at once.

export class SingleFlight {
  private held = false;

  async run<T>(start: () => Promise<T>, busy: () => Error): Promise<T> {
    if (this.held) throw busy();
    this.held = true;
    try {
      return await start();
    } finally {
      this.held = false;
    }
  }
}
