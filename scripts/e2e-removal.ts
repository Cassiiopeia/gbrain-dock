// The removal case of e2e.ts: what a person does in Windows (Apps & features / Control Panel "Uninstall") against a real install.
//   upgrade over the previous release, start at sign-in, the exact UninstallString, the choice window driven by UI Automation
//   (program only / cancel / everything, also while running), screenshots, and a list of everything that must be gone.
// Runs only on a throwaway Windows machine (GBRAIN_DOCK_E2E_REAL=1). It refuses when an install or data is already there.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Box, run as runProgram } from "./e2e.ts";

interface Helpers {
  run: typeof runProgram;
  check(condition: unknown, what: string): void;
  /** The program under test: the build of this checkout. */
  exe: string;
  /** The release the person would download, and the one before it (an upgrade starts from that). */
  published?: string;
  previous?: string;
  shotsDir: string;
}

const APPS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\gbrain-dock";
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const WINDOW_DRIVER = join(import.meta.dir, "e2e-window.ps1");
/** The names Windows' own list shows, which a person needs to recognise the program. */
const REQUIRED_VALUES = ["DisplayName", "DisplayIcon", "DisplayVersion", "Publisher", "EstimatedSize", "UninstallString", "QuietUninstallString"];

const powershell = (script: string) => Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { stdout: "pipe", stderr: "pipe" });
const psText = (script: string) => powershell(script).stdout.toString().trim();
const driver = (...args: string[]) => Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", WINDOW_DRIVER, ...args], { stdout: "pipe", stderr: "pipe" });

/** Values of a registry key as name -> data; null when the key is missing. */
function registryValues(key: string): Record<string, string> | null {
  const out = Bun.spawnSync(["reg.exe", "query", key], { stdout: "pipe", stderr: "ignore" });
  if (out.exitCode !== 0) return null;
  const values: Record<string, string> = {};
  for (const line of out.stdout.toString().split(/\r?\n/)) {
    const row = /^\s{4}(\S+)\s+REG_\w+\s*(.*)$/.exec(line);
    if (row) values[row[1]!] = row[2]!;
  }
  return values;
}

/** Paths of the running gbrain-dock programs (the background program, the tray, the window). */
const runningPaths = () => psText("Get-Process -Name 'gbrain-dock*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }").split(/\r?\n/).filter(Boolean);
const listeningPorts = () => psText("Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.LocalPort }").split(/\r?\n/).filter(Boolean).map(Number);

/** Starts a Windows command line the way the shell does for a registry value: written to a batch file so its quotes stay as they are. */
function startCommandLine(line: string, outputFile?: string): void {
  const file = join(mkdtempSync(join(tmpdir(), "gbd removal cmd-")), "start.cmd");
  // outputFile: what the started program prints, shown by diagnose when a wait runs out
  writeFileSync(file, `@${line}${outputFile ? ` > "${outputFile}" 2>&1` : ""}\r\n`);
  Bun.spawn(["cmd.exe", "/c", file], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true }).unref();
}

const UNINSTALL_OUTPUT_FILE = join(process.env.TEMP ?? "C:\\Windows\\Temp", "gbrain-dock-uninstall-output.txt");

/**
 * Whether a detached child survives here: CI runners refuse the job-object breakaway a detached start needs (proof: run 49603017023),
 * so the delete helper of the uninstall cannot outlive its parent there. On a normal PC it can.
 */
async function canStartDetached(): Promise<boolean> {
  const file = join(tmpdir(), "gbd-detached-probe.txt");
  rmSync(file, { force: true });
  Bun.spawn(["powershell.exe", "-NoProfile", "-Command", `Set-Content -LiteralPath '${file}' ok`], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, detached: true }).unref();
  const isStarted = await until(() => existsSync(file), 6);
  rmSync(file, { force: true });
  return isStarted;
}

/** What is left of the install folder, who holds it, and what the program says when started directly: printed where a wait ran out. */
async function diagnose(installDir: string, stateDir: string, { isRemoval = false } = {}): Promise<void> {
  const files = psText(`if (Test-Path '${installDir}') { Get-ChildItem -Force '${installDir}' | ForEach-Object { $_.Name } }`);
  console.log(`    DIAG install folder: [${files.split(/\r?\n/).join(", ")}]`);
  console.log(`    DIAG running: [${runningPaths().join(", ")}]`);
  console.log(`    DIAG other processes: [${psText("Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'powershell|conhost|cmd|pwsh' } | ForEach-Object { $_.Name + ' ' + $_.Id }").split(/\r?\n/).join(", ")}]`);
  const exe = join(installDir, "gbrain-dock.exe");
  if (existsSync(exe) && isRemoval) {
    const removeTry = powershell(`try { Remove-Item -LiteralPath '${exe}' -Force -ErrorAction Stop; 'removed' } catch { $_.Exception.Message }`);
    console.log(`    DIAG deleting the exe by hand: ${removeTry.stdout.toString().trim()}`);
  } else if (existsSync(exe)) {
    // The sign-in command's program, started directly (no headless host) so its own words show.
    const probe = Bun.spawn([exe, "serve", "--tray"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => probe.kill(), 25_000);
    const [out, err] = await Promise.all([new Response(probe.stdout).text(), new Response(probe.stderr).text()]);
    clearTimeout(timer);
    console.log(`    DIAG "serve --tray" for 25s, exit ${await probe.exited}: ${(out + err).trim().slice(-600)}`);
  }
  const helperLog = process.env.GBRAIN_DOCK_DEL_LOG ?? "";
  console.log(`    DIAG delete helper log: ${helperLog && existsSync(helperLog) ? readFileSync(helperLog, "utf8").trim().split(/\r?\n/).slice(-8).join(" | ") : "none (the helper never started)"}`);
  // Does a console host run a command with no window at all? (what the sign-in start and the delete helper rely on)
  const hostProbe = join(process.env.TEMP ?? "C:\\Windows\\Temp", "gbrain-dock-conhost-probe.txt");
  rmSync(hostProbe, { force: true });
  Bun.spawnSync(["C:\\Windows\\System32\\conhost.exe", "--headless", "cmd.exe", "/c", `echo ok> "${hostProbe}"`], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(3000);
  console.log(`    DIAG conhost --headless runs a command: ${existsSync(hostProbe)}`);
  // Other ways to start a program with no window, for the sign-in command and the delete helper.
  const ways: [string, string[]][] = [
    ["direct detached powershell", ["powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", `Set-Content -LiteralPath '${hostProbe}' ok`]],
    ["cmd start /b", ["cmd.exe", "/c", `start "" /b cmd.exe /c echo ok> "${hostProbe}"`]],
    ["Start-Process hidden", ["powershell.exe", "-NoProfile", "-Command", `Start-Process -WindowStyle Hidden -FilePath cmd.exe -ArgumentList '/c','echo ok> "${hostProbe}"'`]],
  ];
  for (const [name, argv] of ways) {
    rmSync(hostProbe, { force: true });
    Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, detached: true }).unref();
    await Bun.sleep(3000);
    console.log(`    DIAG ${name} runs a command: ${existsSync(hostProbe)}`);
  }
  if (existsSync(UNINSTALL_OUTPUT_FILE)) console.log(`    DIAG uninstall program output: ${readFileSync(UNINSTALL_OUTPUT_FILE, "utf8").trim().slice(-900)}`);
  const logs = join(stateDir, "logs");
  console.log(`    DIAG logs: [${existsSync(logs) ? psText(`Get-ChildItem '${logs}' | ForEach-Object { $_.Name }`).split(/\r?\n/).join(", ") : "no logs folder"}]`);
  for (const name of existsSync(logs) ? psText(`Get-ChildItem '${logs}' | ForEach-Object { $_.Name }`).split(/\r?\n/).filter(Boolean) : []) {
    console.log(`    DIAG ${name} tail:\n${readFileSync(join(logs, name), "utf8").split("\n").slice(-10).join("\n")}`);
  }
}

async function until(condition: () => boolean, seconds: number): Promise<boolean> {
  for (let i = 0; i < seconds * 2; i++) {
    if (condition()) return true;
    await Bun.sleep(500);
  }
  return condition();
}

export async function removal(h: Helpers): Promise<void> {
  if (process.platform !== "win32") throw new Error("the removal case is for Windows");
  if (process.env.GBRAIN_DOCK_E2E_REAL !== "1") throw new Error("this changes the user profile: set GBRAIN_DOCK_E2E_REAL=1 on a throwaway machine");
  const home = homedir();
  const installDir = join(process.env.LOCALAPPDATA!, "gbrain-dock");
  const installed = join(installDir, "gbrain-dock.exe");
  const stateDir = join(home, ".gbrain-dock");
  const brainDir = join(home, ".gbrain");
  const shortcut = join(process.env.APPDATA!, "Microsoft", "Windows", "Start Menu", "Programs", "GBrain-Dock.lnk");
  const found = [installDir, stateDir, brainDir].filter(existsSync);
  if (found.length) throw new Error(`the removal case refused, this machine already has: ${found.join(", ")}`);

  mkdirSync(h.shotsDir, { recursive: true });
  const shot = (name: string) => driver("shot", join(h.shotsDir, `${name}.png`));
  const downloads = mkdtempSync(join(tmpdir(), "gbd removal download-"));
  const stage = (name: string, source: string): Box => {
    const folder = join(downloads, name);
    mkdirSync(folder, { recursive: true });
    copyFileSync(source, join(folder, "gbrain-dock.exe"));
    return { home, real: true, exe: join(folder, "gbrain-dock.exe") };
  };
  const box: Box = { home, real: true, exe: installed };
  // A defect is recorded and the run goes on, so one run lists everything that is wrong.
  const findings: string[] = [];
  const expect = (condition: unknown, what: string) => {
    if (condition) return h.check(true, what);
    findings.push(what);
    console.log(`    FINDING  ${what}`);
  };

  // The user's own AI tool settings: they must come out of the whole install and removal exactly as they went in.
  const claudeJson = join(home, ".claude.json");
  const claudeSettings = join(home, ".claude", "settings.json");
  const codexConfig = join(home, ".codex", "config.toml");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(claudeJson, JSON.stringify({ mcpServers: { "keep-me": { type: "http", url: "http://127.0.0.1:1/keep" } }, theme: "dark" }, null, 2));
  writeFileSync(claudeSettings, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo user-hook" }] }] } }, null, 2));
  writeFileSync(codexConfig, 'model = "keep-me"\n\n[mcp_servers.keepme]\nurl = "http://127.0.0.1:1/keep"\n');
  const userFiles = [claudeJson, claudeSettings, codexConfig];
  const userBefore = userFiles.map((file) => readFileSync(file, "utf8"));
  const pathBefore = psText("[Environment]::GetEnvironmentVariable('Path','User')");

  const firstStart = async (source: Box) => {
    await h.run(source, []);
    expect(existsSync(installed), "the program copied itself to the install folder");
    expect(await until(() => runningPaths().some((path) => path.toLowerCase() === installed.toLowerCase()), 30), "the background program is running");
    expect(await until(() => existsSync(shortcut), 60), "it has a Start menu entry");
  };

  const canDetach = await canStartDetached();
  if (!canDetach) console.log("    RUNNER NOTE  a detached start is refused on this runner, so the uninstall's delete helper cannot outlive its parent here; the list entry must go and the leftover folder is deleted by hand");
  // Removal is finished when the list entry is gone and, where a delete helper can outlive its parent, the install folder is gone too.
  const isUninstallFinished = async (): Promise<boolean> => {
    const isDone = await until(() => !registryValues(APPS_KEY) && (canDetach ? !existsSync(installDir) : true), 90);
    if (isDone && !canDetach) {
      await until(() => runningPaths().length === 0, 30);
      rmSync(installDir, { recursive: true, force: true });
    }
    return isDone;
  };

  let previousVersion: string | undefined;
  try {
    if (h.previous) {
      console.log("  upgrade: the previous release is installed first, with data");
      await firstStart(stage("previous", h.previous));
      previousVersion = registryValues(APPS_KEY)?.DisplayVersion;
      console.log(`    previous version in the list: ${previousVersion}`);
    }
    const first = stage("published", h.published ?? h.exe);
    console.log(h.previous ? "  upgrade over it with the published release" : "  first run of the published release");
    await firstStart(first);
    const upgraded = registryValues(APPS_KEY)?.DisplayVersion;
    console.log(`    version in the list now: ${upgraded}`);
    expect(!h.previous || (await until(() => registryValues(APPS_KEY)?.DisplayVersion !== previousVersion, 30)), "the list shows the new version after the upgrade");

    console.log("  use: settings, brain data, AI tool connections");
    await h.run(box, ["config", "--set", "update.check=false", "--apply"]);
    mkdirSync(join(brainDir, "brain.pglite"), { recursive: true });
    // This fixture has no Dock creation record. Neither it nor unselected backups may be removed.
    writeFileSync(join(brainDir, "brain.pglite", "marker.txt"), "kept?");
    mkdirSync(join(stateDir, "backups"), { recursive: true });
    const backupMarker = join(stateDir, "backups", "user-backup.txt");
    writeFileSync(backupMarker, "original");
    const secret = Bun.spawn([installed, "secret", "set", "mcp-token", "--stdin", "--apply"], { stdin: new Blob(["e2e-token"]), stdout: "pipe", stderr: "pipe", env: { ...process.env, GBRAIN_DOCK_HEADLESS: "1" } });
    await secret.exited;
    await h.run(box, ["harness", "apply", "--apply"], { allowFail: true });
    const claudeWired = !!JSON.parse(readFileSync(claudeJson, "utf8")).mcpServers?.gbrain;
    const codexWired = /\[mcp_servers\.gbrain\]/.test(readFileSync(codexConfig, "utf8"));
    expect(claudeWired && codexWired, `AI tool connections are written (claude ${claudeWired}, codex ${codexWired})`);

    console.log("  the list entry as Windows shows it");
    const values = registryValues(APPS_KEY) ?? {};
    console.log(JSON.stringify(values, null, 2).replace(/[A-Za-z]:\\Users\\[^\\"]+/g, "C:\\Users\\<user>"));
    for (const name of REQUIRED_VALUES) expect(values[name], `the list entry has ${name}`);
    expect(values.DisplayIcon && existsSync(values.DisplayIcon.replace(/,\d+$/, "").replace(/"/g, "")), "DisplayIcon points at a file that exists");

    console.log("  closed, then started again the way sign-in does it");
    const runValue = registryValues(RUN_KEY)?.["gbrain-dock"];
    expect(runValue, "the sign-in start is registered");
    await h.run(box, ["serve", "--stop", "--apply"], { allowFail: true });
    expect(await until(() => runningPaths().length === 0, 30), "nothing runs after closing it");
    // Windows Server 2025 runners start nothing behind `conhost --headless` (proof: run 49602380506); then the command is run without it.
    const hostProbeFile = join(tmpdir(), "gbd-conhost-probe.txt");
    rmSync(hostProbeFile, { force: true });
    Bun.spawnSync(["C:\\Windows\\System32\\conhost.exe", "--headless", "cmd.exe", "/c", "echo", "ok", ">", hostProbeFile], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    await Bun.sleep(3000);
    const hasHeadlessHost = existsSync(hostProbeFile);
    if (!hasHeadlessHost) console.log("    RUNNER NOTE  conhost --headless starts no command on this runner; the sign-in command is run without it");
    startCommandLine(hasHeadlessHost ? (runValue ?? "exit 1") : (runValue ?? "exit 1").replace(/^"[^"]*conhost\.exe"\s+--headless\s+/i, ""));
    console.log(`    sign-in command: ${runValue}`);
    const restarted = await until(() => runningPaths().length > 0, 30);
    expect(restarted, "the sign-in command starts it again");
    if (!restarted) await diagnose(installDir, stateDir);
    const servePath = join(stateDir, "run", "serve.json");
    await until(() => existsSync(servePath), 30);
    const ports = existsSync(servePath) ? JSON.parse(readFileSync(servePath, "utf8")) : {};
    // The web UI port always answers; the engine port (MCP) only once gbrain is installed, which this run does not do.
    const dockPorts = [ports.uiPort].filter(Number.isInteger);
    const arePortsOpen = await until(() => dockPorts.every((port: number) => listeningPorts().includes(port)), 60);
    expect(arePortsOpen, `its ports answer (${dockPorts.join(", ")})`);
    if (!arePortsOpen) console.log(`    DIAG serve.json: ${existsSync(servePath) ? readFileSync(servePath, "utf8").slice(0, 300) : "missing"}; listening: ${listeningPorts().join(",")}; running: ${runningPaths().join(", ")}`);
    await shot("01-running");

    // The command Windows runs when the Uninstall button is pressed, started like the shell does (through cmd).
    const uninstallWindow = "Uninstall *";
    const pressUninstall = async (label: string) => {
      const command = (registryValues(APPS_KEY) ?? {}).UninstallString;
      expect(command, `${label}: the list entry has an UninstallString`);
      startCommandLine(command ?? "exit 1", UNINSTALL_OUTPUT_FILE);
      const shown = await until(() => driver("wait", uninstallWindow, "1").exitCode === 0, 40);
      expect(shown, `${label}: the choice window opens`);
      await Bun.sleep(800);
      await shot(label);
      if (shown) console.log(driver("list", uninstallWindow).stdout.toString());
      return shown;
    };

    console.log("  Cancel: nothing is removed");
    if (await pressUninstall("02-window-cancel")) {
      driver("click", uninstallWindow, "Cancel");
      expect(await until(() => driver("gone", uninstallWindow, "1").exitCode === 0, 15), "the window closes");
    }
    await Bun.sleep(3000);
    expect(existsSync(installed) && registryValues(APPS_KEY) && runningPaths().length > 0, "after Cancel the program, its list entry and the running program are all still there");

    console.log("  program only, while it is running");
    if (await pressUninstall("03-window-program-only")) {
      driver("click", uninstallWindow, "Uninstall");
      const removed = await isUninstallFinished();
      expect(removed, "the program and its list entry are gone");
      if (!removed) await diagnose(installDir, stateDir, { isRemoval: true });
    }
    expect(await until(() => runningPaths().length === 0, 30), "no gbrain-dock process is left (tray included)");
    expect(existsSync(stateDir) && existsSync(join(brainDir, "brain.pglite", "marker.txt")), "settings and brain are kept, as the window says");
    expect(!registryValues(RUN_KEY)?.["gbrain-dock"], "the sign-in start is removed");
    expect(!existsSync(shortcut), "the Start menu entry is removed");
    await shot("04-after-program-only");

    console.log("  install again: it finds the old data");
    await firstStart(stage("again", h.published ?? h.exe));
    expect(existsSync(join(brainDir, "brain.pglite", "marker.txt")) && existsSync(join(stateDir, "config.json")), "the reinstall finds the old settings and brain");

    console.log("  everything");
    await h.run(box, ["secret", "set", "mcp-token", "--stdin", "--apply"], { allowFail: true });
    await h.run(box, ["harness", "apply", "--apply"], { allowFail: true });
    if (await pressUninstall("05-window-everything")) {
      driver("click", uninstallWindow, "Remove all data too*");
      await Bun.sleep(800);
      await shot("06-window-everything-selected");
      driver("click", uninstallWindow, "Uninstall");
      expect(await isUninstallFinished(), "the program and its list entry are gone");
    }
    await until(() => !existsSync(join(stateDir, "config.json")), 30);

    console.log("  only protected data remains");
    expect(!existsSync(installDir), "install folder is gone");
    expect(existsSync(stateDir) && readdirSync(stateDir).join(",") === "backups", `only the unselected backups folder remains in settings (left: ${existsSync(stateDir) ? readdirSync(stateDir).join(", ") : "no folder"})`);
    expect(existsSync(backupMarker) && readFileSync(backupMarker, "utf8") === "original", "the backup is intact");
    const marker = join(brainDir, "brain.pglite", "marker.txt");
    expect(existsSync(marker) && readFileSync(marker, "utf8") === "kept?", "the user-created brain is intact");
    expect(!existsSync(shortcut), "Start menu entry is gone");
    expect(!registryValues(RUN_KEY)?.["gbrain-dock"], "sign-in start is gone");
    expect(!registryValues(APPS_KEY), "list entry is gone");
    expect(runningPaths().length === 0, "no gbrain-dock process is running");
    expect(!dockPortsStillOpen(ports), "no port of it is open");
    expect(!psText("Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -like '*gbrain*' } | ForEach-Object { $_.TaskName }"), "no scheduled task");
    expect(!psText("Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*gbrain*' } | ForEach-Object { $_.Name }"), "no service");
    expect(psText("[Environment]::GetEnvironmentVariable('Path','User')") === pathBefore, "the user PATH is as before");
    const userAfter = userFiles.map((file) => readFileSync(file, "utf8"));
    expect(userAfter[0]!.includes("keep-me") && !/"gbrain"/.test(userAfter[0]!), "Claude: the user's MCP entry stays, the gbrain one is gone");
    expect(!/gbrain/.test(userAfter[1]!) && userAfter[1]!.includes("user-hook"), "Claude settings: no gbrain hook, the user's hook stays");
    expect(userAfter[2]!.includes("keep-me") && !/mcp_servers\.gbrain\]/.test(userAfter[2]!), "Codex: the user's settings stay, the gbrain entry is gone");
    // Content must be unchanged; a byte difference (formatting, line ends) is printed so it can be traced to its writer.
    const isSameJson = (before: string, after: string) => JSON.stringify(JSON.parse(after)) === JSON.stringify(JSON.parse(before));
    userFiles.forEach((file, index) => {
      if (userAfter[index] !== userBefore[index]) console.log(`    DIAG ${file.split(/[\\/]/).slice(-2).join("/")} differs in bytes: before ${userBefore[index]!.length} chars, after ${userAfter[index]!.length}, CRLF after: ${userAfter[index]!.includes("\r\n")}, first difference at ${[...userBefore[index]!].findIndex((c, i) => c !== userAfter[index]![i])}`);
    });
    expect(isSameJson(userBefore[0]!, userAfter[0]!) && isSameJson(userBefore[1]!, userAfter[1]!) && userAfter[2]!.trim() === userBefore[2]!.trim(), "the user's AI tool files have the same content as before the install");
    await shot("07-after-everything");

    console.log("  Control Panel > Programs and Features");
    await firstStart(stage("controlpanel", h.published ?? h.exe));
    Bun.spawn(["control.exe", "appwiz.cpl"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref();
    const panel = await until(() => driver("wait", "Programs and Features", "1").exitCode === 0, 40);
    console.log(`    Programs and Features window shown: ${panel}`);
    if (panel) {
      await Bun.sleep(3000);
      await shot("08-control-panel");
      const rows = driver("list", "Programs and Features").stdout.toString().split("\n").filter((line) => /gbrain|GBrain/i.test(line));
      console.log(rows.join("\n"));
      if (rows.length === 0) {
        // The list view shows the entry in the screenshot (08-control-panel.png) but UI Automation exposes no rows here (run 49610847724).
        console.log("    NOT CHECKED: the driver sees no rows in Programs and Features on this runner, so Uninstall from Control Panel is not driven; the same UninstallString is driven above");
        Bun.spawnSync([installed, "uninstall", "--apply", "--remove-data", "--remove-brain"]);
      } else {
      driver("click", "Programs and Features", "GBrain-Dock*");
      await Bun.sleep(1000);
      await shot("09-control-panel-selected");
      // The toolbar button when it shows, else the double-click that Programs and Features treats as Uninstall.
      if (driver("click", "Programs and Features", "Uninstall").exitCode !== 0) driver("doubleclick", "Programs and Features", "GBrain-Dock*");
      expect(await until(() => driver("wait", uninstallWindow, "1").exitCode === 0, 30), "Control Panel's Uninstall opens the same choice window");
      await shot("10-control-panel-window");
      driver("click", uninstallWindow, "Remove all data too*");
      driver("click", uninstallWindow, "Uninstall");
      expect(await isUninstallFinished(), "removed from Control Panel");
      driver("shot", join(h.shotsDir, "11-control-panel-after.png"));
      }
    } else {
      console.log("    NOT CHECKED: Programs and Features did not show on this runner");
      Bun.spawnSync([installed, "uninstall", "--apply", "--remove-data", "--remove-brain"]);
    }
  } finally {
    await h.run(box, ["serve", "--stop", "--apply"], { allowFail: true }).catch(() => undefined);
    rmSync(downloads, { recursive: true, force: true });
  }
  if (findings.length) throw new Error(`${findings.length} finding(s):\n  - ${findings.join("\n  - ")}`);
}

/** The ports the program listened on before it was removed. */
function dockPortsStillOpen(ports: { port?: number; uiPort?: number }): boolean {
  const open = listeningPorts();
  return [ports.port, ports.uiPort].some((port) => typeof port === "number" && open.includes(port));
}
