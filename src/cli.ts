#!/usr/bin/env bun
// gbrain-dock: gbrain-dock engine CLI. Every command prints one JSON document (see core/contract.ts).
// With no command (a double-click in Explorer) gbrain-dock starts or opens the web UI; `gbrain-dock help` prints the command list.
// Global flags: --home <dir> (isolated user home), --port <n> (gbrain HTTP port), --apply (allow writes).

import { fail, DockError, type CommandResult } from "./core/contract.ts";
import { makeCtx, type Ctx } from "./core/context.ts";
import { assertKnownOptions, VALUE_OPTIONS } from "./core/cli-options.ts";
import { isHeadless } from "./core/headless.ts";
import { setProcessActor, startAction, type Action } from "./core/action-log.ts";
import { harnessCommand } from "./commands/harness.ts";
import { VERSION } from "./version.ts";

export interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
  isSetRepeated?: boolean;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let isSetRepeated = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
      // One value per flag name: a second --set would silently drop the first, so mark it for refusal.
      if (name === "set" && name in flags) isSetRepeated = true;
      if (eq > 0) flags[name] = arg.slice(eq + 1);
      else if (VALUE_OPTIONS.has(name) && i + 1 < argv.length) flags[name] = argv[++i];
      else flags[name] = true;
    } else if (arg === "-v" || arg === "-h") flags[arg === "-v" ? "version" : "help"] = true;
    else positionals.push(arg);
  }
  // A bare --version/--help must answer, not start the launcher (which also turns on autostart).
  const fallback = flags.help === true ? "help" : flags.version === true ? "version" : "launch";
  return { command: positionals.shift() ?? fallback, positionals, flags, isSetRepeated };
}

const HELP = {
  usage: "gbrain-dock <command> [options]",
  commands: {
    "(none)": "start gbrain-dock serve --tray in the background if it is not running, then open the management window (what a double-click does)",
    status: "show the running supervisor, Ollama, LLM, queue and update status (computed directly when no supervisor runs)",
    doctor: "check bun, gbrain, Ollama, the embedding model, the LLM provider, the API key and the server",
    onboard: "run the automatic install flow in gbrain-dock serve and wait (--api-key-file/--api-key-stdin stores the key first, --from <step> retries, --status shows it, --open opens the web UI)",
    setup: "plan (or --apply) first-run setup: config.json, API key, gbrain AI settings, MCP token (setup detect: what this PC already has; setup modes: the ways to use it)",
    "ui-window": "open the management window (WebView2 on Windows, the default browser on macOS) on the running gbrain-dock serve's web UI; one window per user, a second start brings it to the front",
    exec: "exec -- gbrain ...: run gbrain in this terminal with the brain's folder and database password that Dock uses",
    serve: "run the supervisor: owns the gbrain HTTP server, the maintenance queue and the engine API (--tray adds the tray icon on Windows and in the macOS app)",
    autostart: "autostart [status|on|off] [--apply]: start gbrain-dock serve --tray at sign-in (Windows: HKCU Run, macOS: LaunchAgent)",
    harness: "harness [status|apply|remove|replace|restore] [--profile <path>] [--harness id] [--target id]: connect or disconnect agent profiles one by one (install = apply); replace swaps a tool's own gbrain entry for gbrain-dock's after a backup, restore puts it back",
    secret: "secret [status|set <name> --stdin --apply]: store api-key, mcp-token or update-token from stdin (values are never printed)",
    maintenance: "show the maintenance schedule and last run (--apply runs import, embed and summarize now; --steps a;b picks steps)",
    ingest: "plan importing the changed document folders (--source s for one source, --folder path for one folder; --apply starts it in gbrain-dock serve)",
    summarize: "summarize captured sessions into worklog pages (--apply starts it in gbrain-dock serve)",
    sessions: "sessions [cleanup|restore] [--apply]: list the stored sessions that are no conversation of a person (runs a tool started itself, greeting-only, empty); --apply removes them and their summaries (gbrain keeps them 72 hours); restore --apply puts them back",
    embedding: "embedding [show|set --source local-ollama|remote-ollama|none --model id --url address | --recommended] [--apply]: what this PC recommends for search by meaning and why, and the choice now; set changes it (a brain that exists is re-embedded in the background of gbrain-dock serve)",
    brain: "brain restore --from <brain folder> [--apply]: put an existing brain (an earlier setup or a backup) in place of the current one, which is set aside; sources are re-stamped, a new MCP token is issued and the AI tools reconnected",
    "gbrain-update": "gbrain version on GitHub vs installed (--check asks now; --apply installs with backup, verification and rollback (--even-if-busy goes on although an AI tool called gbrain in the last minutes; --even-if-shared updates a PostgreSQL database that other devices may use; --without-database-backup updates a PostgreSQL brain that cannot be dumped); --rollback --apply restores the previous version)",
    team: "team brains read over MCP: team [list|connect --name n --url u --key-stdin|enable|disable|remove --id x|search --q words|invite create --id x --person n --out file|invite accept --file f (or --stdin) [--device n]] [--apply]",
    admin: "for whoever runs the shared gbrain server: admin [connect --url u --key-stdin|disconnect|server [start|stop|restart|logs|dashboard]|config|team|token|member|key <action>] (changes need --apply)",
    config: "show config.json (--set key=value --apply to change one value)",
    uninstall: "uninstall [--apply] [--ask] [--text] [--remove-data] [--remove-backups] [--remove-brain] [--remove-ollama]: remove gbrain-dock from this PC (--ask opens the choice window Apps & features shows); data stays unless chosen",
    storage: "storage [cleanup] [--apply]: where gbrain-dock keeps things on this PC and how big they are; cleanup removes old backups and download leftovers",
    "private-server": "private-server [status|setup --apply|start|stop]: the PostgreSQL GBrain-Dock runs on this PC for the brain (Windows, macOS)",
    update: "check for a new gbrain-dock release (--apply to install it; a running gbrain-dock serve is stopped, replaced and started again by itself, and the old version comes back if the new one does not start; --rollback --apply goes back one version)",
    "update-run": "internal: carries out a self update after gbrain-dock serve stopped (started by serve, not by hand)",
    version: "print the gbrain-dock version",
  },
  global: { "--home <dir>": "use <dir> as the user home (isolated test run)", "--port <n>": "gbrain HTTP port", "--apply": "perform the plan" },
};

type Handler = (ctx: Ctx, args: ParsedArgs, deps?: { shouldRecordCrashes?: boolean }) => Promise<CommandResult>;

// Literal import() calls so bun build --compile bundles every command.
async function lazy(load: () => Promise<Record<string, unknown>>, name: string): Promise<Handler> {
  const mod = await load();
  if (typeof mod[name] !== "function") throw new DockError("not_implemented", `${name} is not available in this build`);
  return mod[name] as Handler;
}

async function dispatch(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  // --help / -h on any command: print the list, run nothing
  if (args.flags.help === true) return { ok: true, command: "help", code: "help", apply: false, data: HELP, next: null, contract_version: 1 };
  switch (args.command) {
    case "harness": {
      const action = (args.positionals[0] ?? "status") as "status" | "apply" | "install" | "remove" | "replace" | "restore";
      if (!["status", "apply", "install", "remove", "replace", "restore"].includes(action)) throw new DockError("bad_arguments", `unknown harness action: ${action}`, "gbrain-dock harness [status|apply|remove|replace|restore] [--profile <path>]");
      return harnessCommand(ctx, {
        action,
        profile: typeof args.flags.profile === "string" ? args.flags.profile : undefined,
        harness: typeof args.flags.harness === "string" ? args.flags.harness : undefined,
        target: typeof args.flags.target === "string" ? args.flags.target : undefined,
      });
    }
    case "doctor":
      return (await lazy(() => import("./commands/doctor.ts"), "doctorCommand"))(ctx, args);
    case "setup":
      if (["detect", "modes"].includes(args.positionals[0])) return (await lazy(() => import("./commands/setup-guide.ts"), "setupGuideCommand"))(ctx, args);
      return (await lazy(() => import("./commands/setup.ts"), "setupCommand"))(ctx, args);
    case "onboard":
      return (await lazy(() => import("./commands/onboard.ts"), "onboardCommand"))(ctx, args);
    case "serve":
      return (await lazy(() => import("./commands/serve.ts"), "serveCommand"))(ctx, args, { shouldRecordCrashes: true });
    case "ui-window":
      return (await lazy(() => import("./commands/ui-window.ts"), "uiWindowCommand"))(ctx, args);
    case "launch":
      return (await lazy(() => import("./commands/launch.ts"), "launchCommand"))(ctx, args);
    case "autostart":
      return (await lazy(() => import("./commands/autostart.ts"), "autostartCommand"))(ctx, args);
    case "team":
      return (await lazy(() => import("./commands/team.ts"), "teamCommand"))(ctx, args);
    case "admin":
      return (await lazy(() => import("./commands/admin.ts"), "adminCommand"))(ctx, args);
    case "config":
      return (await lazy(() => import("./commands/config.ts"), "configCommand"))(ctx, args);
    case "status":
      return (await lazy(() => import("./commands/status.ts"), "statusCommand"))(ctx, args);
    case "uninstall":
      return (await lazy(() => import("./commands/uninstall.ts"), "uninstallCommand"))(ctx, args);
    case "storage":
      return (await lazy(() => import("./commands/storage.ts"), "storageCommand"))(ctx, args);
    case "private-server":
      return (await lazy(() => import("./commands/private-server.ts"), "privateServerCommand"))(ctx, args);
    case "update":
      return (await lazy(() => import("./commands/update.ts"), "updateCommand"))(ctx, args);
    case "update-run":
      return (await lazy(() => import("./commands/update-run.ts"), "updateRunCommand"))(ctx, args);
    case "secret":
      return (await lazy(() => import("./commands/secret.ts"), "secretCommand"))(ctx, args);
    case "maintenance":
      return (await lazy(() => import("./commands/maintenance.ts"), "maintenanceCommand"))(ctx, args);
    case "ingest":
      return (await lazy(() => import("./commands/maintenance.ts"), "ingestCommand"))(ctx, args);
    case "summarize":
      return (await lazy(() => import("./commands/maintenance.ts"), "summarizeCommand"))(ctx, args);
    case "sessions":
      return (await lazy(() => import("./commands/sessions.ts"), "sessionsCommand"))(ctx, args);
    case "embedding":
      return (await lazy(() => import("./commands/embedding.ts"), "embeddingCommand"))(ctx, args);
    case "brain":
      return (await lazy(() => import("./commands/brain.ts"), "brainCommand"))(ctx, args);
    case "gbrain-update":
      return (await lazy(() => import("./commands/gbrain-update.ts"), "gbrainUpdateCommand"))(ctx, args);
    case "version":
      return { ok: true, command: "version", code: "version", apply: false, data: { version: VERSION }, next: null, contract_version: 1 };
    case "help":
    default:
      return { ok: args.command === "help", command: "help", code: args.command === "help" ? "help" : "unknown_command", apply: false, data: HELP, next: null, contract_version: 1 };
  }
}

/** The --port flag must name a TCP port, the same check `config --set port=` applies. */
export function parsePortFlag(value: string | boolean | undefined): number | undefined {
  if (value === undefined) return undefined;
  const port = typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DockError("bad_arguments", `--port must be a TCP port (1-65535), got ${JSON.stringify(value)}`, "gbrain-dock <command> [--port <n>]");
  }
  return port;
}

export async function run(argv: string[]): Promise<{ result: CommandResult; exitCode: number }> {
  const args = parseArgs(argv);
  let commandResult: CommandResult;
  let writeHome: string | undefined;
  let action: Action | undefined;
  setProcessActor(args.command === "serve" || args.command === "launch" ? "app" : `cli:${args.command}`);
  try {
    assertKnownOptions(argv);
    const ctx = makeCtx({
      home: typeof args.flags.home === "string" ? args.flags.home : undefined,
      apply: args.flags.apply === true,
      port: parsePortFlag(args.flags.port),
    });
    // A command that may write says whose home it works on.
    if (ctx.apply) writeHome = ctx.home;
    // The update helper continues the job its update started
    if (ctx.apply && args.command !== "update-run") {
      const verb = /^[a-z-]+$/.test(args.positionals[0] ?? "") ? `.${args.positionals[0]}` : "";
      action = startAction(ctx, `cli.${args.command}${verb}`, { version: VERSION, harness: args.flags.harness, target: args.flags.target });
    }
    commandResult = await dispatch(ctx, args);
  } catch (e) {
    // Top-level boundary: every error becomes the JSON failure envelope the CLI prints.
    commandResult = fail(args.command, e);
  }
  if (commandResult.ok) action?.done({ code: commandResult.code });
  else action?.fail(commandResult.error?.message ?? commandResult.code, { code: commandResult.code });
  if (writeHome) commandResult = { ...commandResult, home: writeHome };
  return { result: commandResult, exitCode: commandResult.ok ? 0 : 1 };
}

/** The no-command launcher: hide our own console when nothing like a terminal started us, and show failures in a message box there. */
async function runLauncher(argv: string[]): Promise<{ result: CommandResult; exitCode: number }> {
  const { isStartedWithoutTerminal, hideConsole, showMessageBox } = await import("./core/console-window.ts");
  const isStartedWithoutTerminalWindow = await isStartedWithoutTerminal();
  if (isStartedWithoutTerminalWindow) await hideConsole();
  const outcome = await run(argv);
  if (isStartedWithoutTerminalWindow && !outcome.result.ok && !isHeadless({ env: process.env })) {
    const error = outcome.result.error;
    showMessageBox("gbrain-dock", `${error?.message ?? outcome.result.code}${error?.hint ? `\n\n${error.hint}` : ""}`);
  }
  return outcome;
}

// Set for every process gbrain-dock starts (the window, serve): their results must not show up in a person's terminal
const STARTED_BY_DOCK = "GBRAIN_DOCK_CHILD";

/** The GUI exe has no console: to a terminal user the text goes to the shell's console, to a pipe or file through stdout. */
async function printOutput(output: string, isStartedByDock: boolean): Promise<void> {
  if (process.platform === "win32" && !isStartedByDock) {
    const { writeToTerminal } = await import("./core/console-window.ts");
    if (await writeToTerminal(output)) return;
  }
  // Started without any stdout (Explorer, a shortcut): the write fails and nobody is there to read it
  process.stdout.on("error", () => {});
  process.stdout.write(output);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const isStartedByDock = process.env[STARTED_BY_DOCK] === "1";
  process.env[STARTED_BY_DOCK] = "1";
  // Before any parsing: everything after "--" goes to gbrain, and its output is gbrain's own, not a JSON result.
  if (argv[0] === "exec") process.exit(await (await import("./commands/exec.ts")).execGbrain(argv.slice(1)));
  const parsed = parseArgs(argv);
  // Apps & features starts "uninstall --ask" in a console of its own: hidden, so only the choice window shows.
  const isLaunch = parsed.command === "launch" || (parsed.command === "uninstall" && parsed.flags.ask === true);
  const { result, exitCode } = isLaunch ? await runLauncher(argv) : await run(argv);
  // The window opener reads the exit code of ui-window to pick the next way to show the UI.
  const code = parseArgs(argv).command === "ui-window" ? (await import("./commands/ui-window.ts")).windowExitCode(result.code, result.ok) : exitCode;
  // The launcher prints one line; every other command prints indented JSON.
  // The one-line uninstall script shows its plan to a person: --text prints the list instead of the JSON
  const isText = parsed.command === "uninstall" && parsed.flags.text === true;
  const output = (isText ? (await import("./commands/uninstall-text.ts")).uninstallText(result) : isLaunch ? JSON.stringify(result) : JSON.stringify(result, null, 2)) + "\n";
  await printOutput(output, isStartedByDock);
  process.exit(code);
}
