// Read-only: background jobs already set up for a gbrain on this PC (macOS LaunchAgents, Windows scheduled tasks). Only their names are kept.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { BUNDLE_ID } from "../core/product.ts";
import { hostPlatform } from "../core/platform.ts";
import { spawnHidden } from "../core/hidden-process.ts";

const LABEL_PATTERN = /<key>Label<\/key>\s*<string>([^<]+)<\/string>/;

/** Labels of the LaunchAgents that mention gbrain; gbrain-dock's own agent (its bundle id) is not one of them. */
export function launchAgentLabelsMentioningGbrain(ctx: Pick<Ctx, "home">): string[] {
  const folder = join(ctx.home, "Library", "LaunchAgents");
  if (!existsSync(folder)) return [];
  const labels: string[] = [];
  for (const name of readdirSync(folder).sort()) {
    if (!name.endsWith(".plist")) continue;
    let text = "";
    try {
      text = readFileSync(join(folder, name), "utf8");
    } catch {
      // unreadable agent file: not listed
      continue;
    }
    if (!/gbrain/i.test(text)) continue;
    const label = LABEL_PATTERN.exec(text)?.[1] ?? name.replace(/\.plist$/, "");
    if (label !== BUNDLE_ID) labels.push(label);
  }
  return labels;
}

/** Task names of `schtasks /query /fo csv /nh` that mention gbrain (first CSV column, folder part dropped). */
export function scheduledTaskNamesMentioningGbrain(csv: string): string[] {
  const names = new Set<string>();
  for (const line of csv.split(/\r?\n/)) {
    const first = /^"([^"]*)"/.exec(line)?.[1];
    if (first && /gbrain/i.test(first) && !first.toLowerCase().includes(BUNDLE_ID.toLowerCase())) names.add(first.replace(/^\\/, ""));
  }
  return [...names];
}

export type ScheduledTaskReader = () => Promise<string | null>;

const realScheduledTasks: ScheduledTaskReader = async () => {
  try {
    const child = spawnHidden(["schtasks.exe", "/query", "/fo", "csv", "/nh"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const stdout = await new Response(child.stdout).text();
    return (await child.exited) === 0 ? stdout : null;
  } catch {
    // schtasks not available: no tasks are listed
    return null;
  }
};

/** Background jobs of the user's gbrain, by name; other systems (cron, systemd) are not looked at. */
export async function listGbrainBackgroundJobs(ctx: Pick<Ctx, "home">, readScheduledTasks: ScheduledTaskReader = realScheduledTasks): Promise<string[]> {
  const agents = launchAgentLabelsMentioningGbrain(ctx);
  if (!hostPlatform.isWindows) return agents;
  const csv = await readScheduledTasks();
  return [...agents, ...(csv ? scheduledTaskNamesMentioningGbrain(csv) : [])];
}
