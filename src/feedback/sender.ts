// What the feedback form starts with: the name is git's global user.name (git is usually installed on a developer PC).
// Read-only; no git, no value or a failing git all give "" (the field stays empty).

import { FEEDBACK_SENDER_MAX } from "../core/contract-feedback.ts";
import { spawnHidden } from "../core/hidden-process.ts";

async function gitConfig(key: string): Promise<string> {
  try {
    const child = spawnHidden(["git", "config", "--global", key], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => child.kill(), 3000);
    const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    clearTimeout(timer);
    return code === 0 ? text.trim() : "";
  } catch {
    // git is not installed (spawn fails): there is no default.
    return "";
  }
}

export async function defaultSender(): Promise<{ sender: string }> {
  const name = await gitConfig("user.name");
  return { sender: name.replace(/\s+/g, " ").trim().slice(0, FEEDBACK_SENDER_MAX) };
}
