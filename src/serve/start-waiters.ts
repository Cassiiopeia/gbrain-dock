// Who waits for the gbrain server: told when it answers, or as soon as its start is given up (nothing will retry it).

export class StartWaiters {
  /** Starts tried so far, and why the latest one ended for good; null while it may still come up. */
  private attempt = 0;
  private givenUp: string | null = null;
  private listeners: ((error?: Error) => void)[] = [];

  /** The latest start: its number and why it ended for good. */
  outcome(): { attempt: number; givenUp: string | null } {
    return { attempt: this.attempt, givenUp: this.givenUp };
  }

  begin(): void {
    this.attempt++;
    this.givenUp = null;
  }

  /** A stop takes back the verdict: the next start is judged on its own. */
  reset(): void {
    this.givenUp = null;
  }

  giveUp(reason: string): void {
    this.givenUp = reason;
    this.tell(givenUpError(reason));
  }

  answered(): void {
    this.tell();
  }

  /** Resolve once the server answers; reject as soon as the start is given up, else after timeoutMs. */
  wait(timeoutMs: number, lastError: () => string | null): Promise<void> {
    if (this.givenUp) return Promise.reject(givenUpError(this.givenUp));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((listener) => listener !== done);
        const cause = lastError();
        reject(new Error(`gbrain server did not become healthy within ${Math.round(timeoutMs / 1000)}s${cause ? `: ${cause}` : ""}`));
      }, timeoutMs);
      const done = (error?: Error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      this.listeners.push(done);
    });
  }

  private tell(error?: Error): void {
    const listeners = this.listeners;
    this.listeners = [];
    for (const listener of listeners) listener(error);
  }
}

const givenUpError = (reason: string) => new Error(`gbrain server will not start: ${reason}`);
