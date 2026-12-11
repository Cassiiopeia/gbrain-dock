// Starting a process that outlives this one (the supervisor from the launcher, the new gbrain-dock from the update helper).

import { spawn } from "node:child_process";

export interface DetachedChild {
  pid: number;
  /** Settles when the started process exits (it normally outlives the starter). */
  exited: Promise<number>;
}

/** Detached, no window, no stdio: bun ends non-detached children when their parent exits. */
export function spawnDetached(cmd: string[]): DetachedChild {
  const child = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: "ignore", windowsHide: true });
  const exited = new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? -1));
    child.once("error", () => resolve(-1));
  });
  child.unref();
  return { pid: child.pid ?? -1, exited };
}
