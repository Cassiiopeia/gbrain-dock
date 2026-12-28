// The options of the command line. Anything else is refused before a command runs: a misspelled or badly quoted --home
// must never fall back to the real settings.

import { DockError } from "./contract.ts";

export const VALUE_OPTIONS = new Set(["home", "port", "harness", "target", "profile", "folder", "api-key-file", "docs", "ca-file", "set", "tail", "source", "channel", "steps", "from", "url", "model", "store", "name", "scope", "project", "handle", "display-name", "contact", "memo", "member", "token-id", "lines", "id", "q", "brains", "person", "read", "write", "out", "file", "device"]);

const SWITCH_OPTIONS = new Set(["apply", "api-key-stdin", "ask", "autostart", "check", "even-if-busy", "even-if-shared", "force", "help", "install", "key-stdin", "local", "no-open", "off", "on", "once", "open", "recommended", "remove-backups", "remove-brain", "remove-data", "remove-ollama", "rollback", "silent", "status", "stdin", "stop", "text", "tray", "version", "without-database-backup", "writer-password-stdin"]);

/** Known option names; "api-key" is listed so that setup can say why a key is never taken from the command line. */
const isKnown = (name: string) => VALUE_OPTIONS.has(name) || SWITCH_OPTIONS.has(name) || name === "api-key";

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = current;
  }
  return previous[b.length]!;
}

/** The known option a typo most likely meant; "--home /x" given as one argument names --home. */
function closestOption(name: string): string | null {
  const word = name.split(/\s/)[0]!;
  const ranked = [...VALUE_OPTIONS, ...SWITCH_OPTIONS].map((option) => ({ option, distance: editDistance(word, option) })).sort((a, b) => a.distance - b.distance);
  return ranked[0]!.distance <= 2 ? ranked[0]!.option : null;
}

/** Throws for the first option that is unknown or lacks its value. */
export function assertKnownOptions(argv: string[]): void {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
    if (!isKnown(name)) {
      const closest = closestOption(name);
      throw new DockError("bad_arguments", `unknown option: --${name}; nothing was run`, closest ? `did you mean --${closest}?` : "gbrain-dock help lists the commands");
    }
    if (!VALUE_OPTIONS.has(name)) continue;
    const optionValue = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (!optionValue || (eq <= 0 && optionValue.startsWith("--"))) throw new DockError("bad_arguments", `--${name} needs a value; nothing was run`, `gbrain-dock <command> --${name} <value>`);
  }
}
