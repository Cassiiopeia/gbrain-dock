// Process helpers for the supervisor: tree kill, liveness and command-line lookup by pid.
// Every kill goes through a pid we recorded ourselves and verified by command line; nothing here searches processes by pattern or image name.

const isWindows = process.platform === "win32";

export interface ProcessOps {
  isAlive(pid: number): boolean;
  /** Full command line of a running process, or null when it is gone or unreadable. */
  commandLine(pid: number): Promise<string | null>;
  /** End a process and its real descendants. Callers verify the process is the one they expect first. */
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

/** One row of the process list; startedAtMs is null where the platform list has no start time (macOS, Linux). */
export interface ProcessRow {
  pid: number;
  parentPid: number;
  startedAtMs: number | null;
}

/**
 * Real descendants of rootPid, deepest first: a row counts only when its parent link points at the parent and it started
 * no earlier than that parent (a reused PID keeps a stale parent link on Windows). This process and its subtree are never listed.
 */
export function findRealDescendants(rows: ProcessRow[], rootPid: number, selfPid: number): number[] {
  const byParent = new Map<number, ProcessRow[]>();
  for (const row of rows) byParent.set(row.parentPid, [...(byParent.get(row.parentPid) ?? []), row]);
  const startedAtById = new Map(rows.map((row) => [row.pid, row.startedAtMs]));
  const found: number[] = [];
  const queue = [rootPid];
  const seen = new Set<number>([rootPid]);
  while (queue.length) {
    const parent = queue.shift()!;
    const parentStartedAt = startedAtById.get(parent) ?? null;
    for (const child of byParent.get(parent) ?? []) {
      if (child.pid === selfPid || child.pid === rootPid || seen.has(child.pid)) continue;
      if (parentStartedAt !== null && child.startedAtMs !== null && child.startedAtMs < parentStartedAt) continue;
      seen.add(child.pid);
      found.push(child.pid);
      queue.push(child.pid);
    }
  }
  return found.reverse();
}

/** The process list, or null when it cannot be read (callers then treat the answer as "could not check"). */
export async function listProcessRows(): Promise<ProcessRow[] | null> {
  try {
    if (isWindows) {
      const script = "Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { '{0},{1},{2}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } }";
      const listed = await capture(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
      if (listed.code !== 0) return null;
      return parseProcessRows(listed.out, true);
    }
    const listed = await capture(["ps", "-axo", "pid=,ppid="]);
    return listed.code === 0 ? parseProcessRows(listed.out, false) : null;
  } catch {
    return null;
  }
}

/** Windows lines are `pid,parentPid,startedAtMs`; ps lines are `pid ppid`. Unparsable lines are skipped. */
export function parseProcessRows(text: string, hasStartTime: boolean): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(hasStartTime ? "," : /\s+/);
    const [pid, parentPid, startedAt] = parts.map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(parentPid) || parts.length < (hasStartTime ? 3 : 2)) continue;
    rows.push({ pid, parentPid, startedAtMs: hasStartTime && Number.isFinite(startedAt) ? startedAt : null });
  }
  return rows;
}

export interface ProcessCommandLine {
  pid: number;
  commandLine: string;
}

/** Every running process with its command line, or null when the list cannot be read. */
export async function listProcessCommandLines(): Promise<ProcessCommandLine[] | null> {
  try {
    if (isWindows) {
      const script = "Get-CimInstance Win32_Process | ForEach-Object { if ($_.CommandLine) { '{0}|{1}' -f $_.ProcessId, ($_.CommandLine -replace '\\r?\\n', ' ') } }";
      const listed = await capture(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
      return listed.code === 0 ? parseCommandLines(listed.out, "|") : null;
    }
    const listed = await capture(["ps", "-axo", "pid=,args="]);
    return listed.code === 0 ? parseCommandLines(listed.out, " ") : null;
  } catch {
    return null;
  }
}

/** Lines are `pid<separator>command line`; unparsable lines are skipped. */
export function parseCommandLines(text: string, separator: "|" | " "): ProcessCommandLine[] {
  const rows: ProcessCommandLine[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const cut = trimmed.indexOf(separator);
    const pid = Number(trimmed.slice(0, cut));
    if (cut > 0 && Number.isInteger(pid) && pid > 0) rows.push({ pid, commandLine: trimmed.slice(cut + 1).trim() });
  }
  return rows;
}

async function endOne(pid: number): Promise<void> {
  if (isWindows) {
    // No /T: the tree is walked above from verified parent links, never by taskkill.
    await capture(["taskkill.exe", "/F", "/PID", String(pid)]);
    return;
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/** Ends pid and its real descendants (never this process, never a group or image name). The caller has checked that pid is what it expects. */
async function killTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isAlive(pid)) return;
  const rows = await listProcessRows();
  // Unreadable list: end only the pid itself.
  const descendants = rows ? findRealDescendants(rows, pid, process.pid) : [];
  for (const target of [...descendants, pid]) await endOne(target);
  for (let i = 0; i < 50 && isAlive(pid); i++) await Bun.sleep(100);
}

export const realProcessOps: ProcessOps = { isAlive, commandLine, killTree };

/** True when a command line is a gbrain HTTP server bound to the given port. */
export function isGbrainHttpServer(cmdline: string | null, port: number): boolean {
  if (!cmdline) return false;
  return /\bserve\b/.test(cmdline) && /--http\b/.test(cmdline) && new RegExp(`--port[ =]"?${port}\\b`).test(cmdline);
}

/** True when a command line is gbrain-dock itself (the exe, the macOS app or `bun ... gbrain-dock`). */
export function isGbrainDockProcess(cmdline: string | null): boolean {
  return !!cmdline && /gbrain[- ]?dock/i.test(cmdline);
}

export interface VerifiedEnd {
  ended: boolean;
  /** Why the process was left alone; null when it was ended or already gone. */
  note: string | null;
}

/** Ends pid's tree only when its command line passes isExpected: a stale or reused PID is left alone with a note for the log. */
export async function endIfExpected(proc: ProcessOps, pid: number, isExpected: (cmdline: string | null) => boolean, label: string): Promise<VerifiedEnd> {
  if (!proc.isAlive(pid)) return { ended: false, note: null };
  const cmdline = await proc.commandLine(pid);
  if (!isExpected(cmdline)) {
    return { ended: false, note: cmdline ? `pid ${pid} is not ${label}; left untouched` : `could not read the command line of pid ${pid} (expected ${label}); left untouched` };
  }
  await proc.killTree(pid);
  return { ended: true, note: null };
}
