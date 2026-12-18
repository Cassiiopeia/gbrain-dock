// Shared by the session skip and cleanup tests: pages as an older version stored them, and a fake gbrain MCP client.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/core/config.ts";
import type { Ctx } from "../src/core/context.ts";
import { sessionCore } from "../src/maintenance/backfill-page.ts";
import type { McpClient } from "../src/maintenance/mcp-client.ts";
import { tempCtx } from "./engine-helpers.ts";

export const AT = "2026-12-17T09:00:00.000Z";
export const SCRATCH_CWD = "/var/folders/ab/cd/T/gbrain-claude-cli-cwd-4242";
export const FACT_PROMPT = "Extract durable facts from the conversation below. Return only JSON.";
export const REAL_CWD = "/Users/dev/project-alpha";

export const turn = (role: "user" | "assistant", text: string) => ({ type: "message", timestamp: AT, message: { role, content: [{ type: "text", text }] } });
export const session = (id: string, cwd: string, ...entries: unknown[]) => ({ sessionId: id, startedAt: AT, cwd, name: "", entries });
export const withSkip = (isOn: boolean) => ({ ...DEFAULT_CONFIG, capture: { ...DEFAULT_CONFIG.capture, shouldSkipNonConversations: isOn } });

const BRAIN = "fc5cc320-7e0c-4830-b32c-37172e31c43b";

/** A tool-started run, a greeting-only session (already summarized) and a short real session, stored the way an older version stored them (skip rules off). */
export function seedStoredSessions(): Ctx {
  const ctx = tempCtx();
  const root = join(ctx.gbrainHome, ".gbrain", "content", BRAIN, "default");
  const render = sessionCore(withSkip(false)).sessionPage;
  for (const [id, cwd, user] of [["run-1", SCRATCH_CWD, FACT_PROMPT], ["greet-1", REAL_CWD, "hello"], ["real-1", REAL_CWD, "fix typo in README line 3"]]) {
    const page = render("claude-code", session(id, cwd, turn("user", user), turn("assistant", "answer")))!;
    mkdirSync(join(root, page.slug, ".."), { recursive: true });
    writeFileSync(join(root, `${page.slug}.md`), page.content);
  }
  mkdirSync(join(root, "worklog", "2026-12-17"), { recursive: true });
  writeFileSync(join(root, "worklog", "2026-12-17", "greet1.md"), "---\ntitle: x\n---\n\nsummary\n");
  return ctx;
}

export interface FakeMcp extends McpClient {
  deletes: string[];
  restores: unknown[];
}

export function fakeMcp(): FakeMcp {
  const mcp: FakeMcp = {
    deletes: [],
    restores: [],
    async callTool(name, args) {
      if (name === "restore_page") mcp.restores.push(args);
      return name === "get_page" ? { revision: "rev-deleted" } : {};
    },
    async getPage() {
      return { revision: "rev-1" };
    },
    async putPage() {},
    async deletePage(slug) {
      mcp.deletes.push(slug);
    },
  };
  return mcp;
}
