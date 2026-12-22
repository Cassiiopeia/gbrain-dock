// The part of EngineAdapter behind the AI tools page's "bun on PATH" card (macOS).

import type { ShellPathView } from "../core/shell-path.ts";

export interface ShellPathViewMethods {
  /** Whether omp/pi find bun on PATH, and the marked ~/.zprofile line that can be added or removed. */
  getShellPath(): Promise<ShellPathView>;
  setShellPath(isAdded: boolean): Promise<ShellPathView>;
}
