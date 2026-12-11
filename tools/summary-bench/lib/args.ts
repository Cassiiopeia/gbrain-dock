// Command line parsing shared by every stage: positional stage name plus --flag value pairs.

export interface Args {
  stage: string;
  flags: Map<string, string>;
}

export function parseArgs(argv: string[]): Args {
  const flags = new Map<string, string>();
  let stage = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) {
      if (!stage) stage = a;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags.set(a.slice(2), "true");
    else {
      flags.set(a.slice(2), next);
      i++;
    }
  }
  return { stage, flags };
}

export function intFlag(args: Args, name: string, fallback: number): number {
  const raw = args.flags.get(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer, got "${raw}"`);
  return n;
}

export function listFlag(args: Args, name: string): string[] | null {
  const raw = args.flags.get(name);
  return raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : null;
}
