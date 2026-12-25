// Which programs have a file of some folders open, as Windows' Restart Manager tells it. It knows open files only: a program
// that merely has its current folder inside is not reported, and nothing is reported when the lookup fails or takes too long.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnHidden } from "./hidden-process.ts";

const LIMIT_MS = 20_000;
/** Enough to find the holder of a brain: the database has a few thousand files at most. */
const MAX_FILES = 4000;

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Holders {
  [StructLayout(LayoutKind.Sequential)] struct Unique { public int Id; public System.Runtime.InteropServices.ComTypes.FILETIME Started; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info { public Unique Process; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service; public int Type; public uint Status; public uint Session; [MarshalAs(UnmanagedType.Bool)] public bool Restartable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint handle, uint files, string[] names, uint apps, IntPtr a, uint services, string[] s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] Info[] info, ref uint reasons);
  public static string[] Find(string[] files) {
    uint handle; var found = new List<string>();
    if (RmStartSession(out handle, 0, new StringBuilder(64)) != 0) return found.ToArray();
    try {
      if (RmRegisterResources(handle, (uint)files.Length, files, 0, IntPtr.Zero, 0, null) != 0) return found.ToArray();
      uint needed = 0, count = 0, reasons = 0;
      RmGetList(handle, out needed, ref count, null, ref reasons);
      if (needed == 0) return found.ToArray();
      var info = new Info[needed]; count = needed;
      if (RmGetList(handle, out needed, ref count, info, ref reasons) == 0)
        for (var i = 0; i < count; i++) found.Add(info[i].App + "|" + info[i].Process.Id);
    } finally { RmEndSession(handle); }
    return found.ToArray();
  }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$files = @([Console]::In.ReadToEnd() -split "\`n" | Where-Object { $_ })
if ($files.Count) { [Holders]::Find($files) }
`;

function filesUnder(folders: string[]): string[] {
  const files: string[] = [];
  for (const folder of folders) {
    try {
      for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) files.push(join(entry.parentPath, entry.name));
        if (files.length >= MAX_FILES) return files;
      }
    } catch {
      // A folder that cannot be listed adds no names; the caller still reports that it is held.
    }
  }
  return files;
}

/** "name (pid 123)" for each program with a file open in these folders; empty when unknown or not on Windows. */
export async function fileHolders(folders: string[]): Promise<string[]> {
  if (process.platform !== "win32") return [];
  const files = filesUnder(folders);
  if (!files.length) return [];
  try {
    const child = spawnHidden(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], {
      stdin: new TextEncoder().encode(files.join("\n")),
      stdout: "pipe",
      stderr: "ignore",
    });
    const timer = setTimeout(() => child.kill(), LIMIT_MS);
    const text = await new Response(child.stdout).text();
    clearTimeout(timer);
    return text.split(/\r?\n/).filter(Boolean).map((line) => {
      const [name, pid] = line.split("|");
      return `${name} (pid ${pid})`;
    });
  } catch {
    // PowerShell missing or blocked: the holder stays unnamed.
    return [];
  }
}
