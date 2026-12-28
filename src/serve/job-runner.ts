// Starts and stops gbrain-dock's background jobs by the existing-gbrain policy: all of them, or only the ones the person switched on.

import type { Ctx } from "../core/context.ts";
import { withSavedConfig } from "../core/context.ts";
import { EXISTING_GBRAIN_JOBS, type ExistingGbrainJob } from "../onboarding/existing-gbrain-choice.ts";
import { existingGbrainJobPolicy } from "../onboarding/existing-gbrain-hold.ts";

/** The automatic gbrain update is never switched on by hand: it runs only for a gbrain gbrain-dock manages. */
export type DockJob = ExistingGbrainJob | "gbrainUpdate";

export interface JobHook {
  start(): void;
  /** Jobs that cannot be stopped midway (an import already running) leave this out. */
  stop?(): void;
}

export class JobRunner {
  private readonly started = new Set<DockJob>();
  private lastLogged = "";
  /** False until the first apply at start: jobs that must wait for the boot order (the server waits for Ollama) check it. */
  hasApplied = false;

  constructor(
    private readonly ctx: Ctx,
    private readonly hooks: Record<DockJob, JobHook>,
    private readonly log: (line: string) => void,
  ) {}

  /** Brings the running jobs in line with the policy as saved now; safe to call again after every choice and whenever setup may have made the brain. */
  apply(): void {
    const policy = existingGbrainJobPolicy(withSavedConfig(this.ctx));
    const wanted = new Set<DockJob>(policy.isHeld ? policy.enabledJobs : [...EXISTING_GBRAIN_JOBS, "gbrainUpdate"]);
    for (const job of this.started) {
      if (wanted.has(job)) continue;
      this.hooks[job].stop?.();
      this.started.delete(job);
    }
    for (const job of wanted) {
      if (this.started.has(job)) continue;
      this.hooks[job].start();
      this.started.add(job);
    }
    this.hasApplied = true;
    this.logChange(policy.isHeld ? `jobs held: ${policy.reason}; switched on: ${[...policy.enabledJobs].join(", ") || "none"}` : "jobs run: gbrain-dock manages this gbrain");
  }

  /** Stops every job this runner started (shutdown). */
  stopAll(): void {
    for (const job of this.started) this.hooks[job].stop?.();
    this.started.clear();
  }

  /** One log line per change of the policy, not one per call. */
  private logChange(line: string): void {
    if (line === this.lastLogged) return;
    this.lastLogged = line;
    this.log(line);
  }
}
