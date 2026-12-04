// Process helpers for the supervisor: tree kill, liveness and command-line lookup by pid.
// Every kill goes through a pid we recorded ourselves; nothing here searches processes by pattern.

const isWindows = process.platform === "win32";

export interface ProcessOps {
  isAlive(pid: number): boolean;
  /** Full command line of a running process, or null when it is gone or unreadable. */
  commandLine(pid: number): Promise<string | null>;
  /** Kill a process and all of its children. */
  killTree(pid: number): Promise<void>;
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function capture(cmd: string[]): Promise<{ code: number; out: string }> {
  const child = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true });
  const out = await new Response(child.stdout).text();
  await new Response(child.stderr).text();
  return { code: await child.exited, out };
}

async function commandLine(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (isWindows) {
    const script = `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { [Console]::Out.Write($p.CommandLine) }`;
    const lookup = await capture(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
    const text = lookup.out.trim();
    return text ? text : null;
  }
  try {
    const raw = await Bun.file(`/proc/${pid}/cmdline`).text();
    return raw.split("\0").join(" ").trim() || null;
  } catch {
    // No /proc (macOS) or the entry vanished: fall back to ps.
    const lookup = await capture(["ps", "-o", "args=", "-p", String(pid)]);
    return lookup.out.trim() || null;
  }
}

async function killTree(pid: number): Promise<void> {
  if (!isAlive(pid)) return;
  if (isWindows) {
    await capture(["taskkill.exe", "/T", "/F", "/PID", String(pid)]);
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Not a process group leader: kill the pid alone.
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  }
  for (let i = 0; i < 50 && isAlive(pid); i++) await Bun.sleep(100);
}

export const realProcessOps: ProcessOps = { isAlive, commandLine, killTree };

/** True when a command line is a gbrain HTTP server bound to the given port. */
export function isGbrainHttpServer(cmdline: string | null, port: number): boolean {
  if (!cmdline) return false;
  return /\bserve\b/.test(cmdline) && /--http\b/.test(cmdline) && new RegExp(`--port[ =]"?${port}\\b`).test(cmdline);
}
