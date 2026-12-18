// "Bring the management window to the front" as decisions over small injected operations (native.ts supplies the Win32
// ones, tests supply fakes). Windows refuses a foreground switch from a background process, so each step is followed by
// a check of what really happened, and the result is reported as it is, never as a hoped-for success.

/** How far the window got; only "foreground" means it is the active window. */
export type FrontState = "foreground" | "on-top" | "behind";

export interface FrontResult {
  state: FrontState;
  /** What was done, in order (for the log). */
  steps: string[];
}

export interface FrontOps {
  isMinimized(): boolean;
  /** Restores a minimized window, shows a hidden one. */
  showOrRestore(): void;
  /** Moves a window outside every monitor into view; says what it did, null when it was fine. */
  moveIntoView(): string | null;
  isForeground(): boolean;
  /** BringWindowToTop and SetForegroundWindow. */
  requestForeground(): void;
  /** The same request while this thread's input is attached to the thread of the current foreground window. */
  requestForegroundWithInputAttached(): void;
  /** Always-on-top on and off again: lifts the window above the normal ones without activating it; false when the call failed. */
  raiseAboveOthers(): boolean;
  /** Flashes the taskbar button until the window is activated. */
  flashTaskbarButton(): void;
  /** Nothing covers the window at its center point. */
  isVisibleAtCenter(): boolean;
}

/** Time the system needs to settle the foreground change before it is read back. */
const FOREGROUND_SETTLE_MILLISECONDS = 40;

/** Runs one operation; a failing one is noted in the steps and the sequence goes on with the next check. */
function attempt<T>(steps: string[], name: string, run: () => T, fallback: T): T {
  try {
    return run();
  } catch (error) {
    // A failed Win32 call must not stop the later steps; the log carries the reason.
    steps.push(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);
    return fallback;
  }
}

/** Restore > ask for the foreground > attach input > raise and flash; stops at the first step that makes it the foreground window. */
export async function bringToFront(ops: FrontOps, pause: (milliseconds: number) => Promise<void> = (milliseconds) => Bun.sleep(milliseconds)): Promise<FrontResult> {
  const steps: string[] = [];
  const isMinimized = attempt(steps, "minimized check", () => ops.isMinimized(), false);
  attempt(steps, "show", () => ops.showOrRestore(), undefined);
  steps.push(isMinimized ? "restored" : "shown");
  const moved = attempt(steps, "move into view", () => ops.moveIntoView(), null);
  if (moved) steps.push(moved);
  const isInForegroundNow = async (): Promise<boolean> => {
    await pause(FOREGROUND_SETTLE_MILLISECONDS);
    return attempt(steps, "foreground check", () => ops.isForeground(), false);
  };

  attempt(steps, "foreground request", () => ops.requestForeground(), undefined);
  if (await isInForegroundNow()) return { state: "foreground", steps };
  steps.push("foreground request refused");

  attempt(steps, "attached foreground request", () => ops.requestForegroundWithInputAttached(), undefined);
  if (await isInForegroundNow()) return { state: "foreground", steps: [...steps, "foreground after attaching input"] };
  steps.push("still refused after attaching input");

  steps.push(attempt(steps, "raise", () => ops.raiseAboveOthers(), false) ? "raised above other windows" : "raise not done");
  attempt(steps, "flash", () => ops.flashTaskbarButton(), undefined);
  steps.push("taskbar flash requested");
  if (await isInForegroundNow()) return { state: "foreground", steps };
  const isVisible = attempt(steps, "visibility check", () => ops.isVisibleAtCenter(), false);
  return { state: isVisible ? "on-top" : "behind", steps };
}

/** One log line that says what really happened. */
export function describeFront(result: FrontResult): string {
  const detail = `steps: ${result.steps.join(", ")}`;
  if (result.state === "foreground") return `in front (foreground window); ${detail}`;
  if (result.state === "on-top") return `on top of the other windows but not active, Windows kept another window in the foreground; ${detail}`;
  return `still behind other windows, Windows kept another window in the foreground; ${detail}`;
}
