// Mock harness plans: the same step shapes the real modules return, built from the mock findings.

import type { Plan, Step } from "../../harness/types.ts";
import { m } from "../../core/i18n.ts";
import type { HarnessApplyRequest, HarnessItem, HarnessPlanRequest } from "../types.ts";

/** Findings after a mock apply: none after remove, app-managed entries after install. */
export function appliedFindings(harnessItem: HarnessItem, operation: HarnessApplyRequest["operation"]): HarnessItem["findings"] {
  const root = harnessItem.target.root;
  if (operation === "remove") return [{ item: "mcp_entry", path: `${root}/mcp.json`, owner: "unknown", state: "absent" }];
  return [
    { item: "mcp_entry", path: `${root}/mcp.json`, owner: "gbrain-dock", state: "managed" },
    ...(harnessItem.verification === "mcp_only" ? [] : [{ item: "recall_extension", path: `${root}/extensions/gbrain-memory.ts`, owner: "gbrain-dock" as const, state: "managed" as const }]),
  ];
}

function mcpStep(root: string, port: number): Step {
  return {
    op: "json_set",
    path: `${root}/mcp.json`,
    pointer: ["mcpServers", "gbrain"],
    value: { url: `http://127.0.0.1:${port}/mcp`, bearer: "<managed-token>" },
    item: "mcp_entry",
    summary: `${m("store-plan.01", { port })}`,
  };
}

/** The recall extension and the rules block (harnesses that take more than the MCP entry). */
function extensionSteps(root: string): Step[] {
  return [
    {
      op: "file_write",
      path: `${root}/extensions/gbrain-memory.ts`,
      content: "// Managed gbrain memory recall & capture extension\nexport default function register() { /* ... */ }",
      item: "recall_extension",
      summary: m("store-plan.02"),
    },
    {
      op: "block_upsert",
      path: `${root}/AGENTS.md`,
      id: "gbrain-dock-gbrain",
      style: "html",
      body: m("store-plan.03"),
      item: "instructions_block",
      summary: m("store-plan.04"),
    },
  ];
}

function installSteps(item: HarnessItem, port: number, warnings: string[]): Step[] {
  const root = item.target.root;
  const steps: Step[] = [mcpStep(root, port), ...(item.verification !== "mcp_only" ? extensionSteps(root) : [])];
  if (item.connection === "modified") {
    steps.push({ op: "skip", item: "instructions_block", path: `${root}/AGENTS.md`, reason: m("store-plan.05"), summary: m("store-plan.06") });
    warnings.push(m("store-plan.07"));
  }
  return steps;
}

function removeStep(finding: HarnessItem["findings"][number]): Step {
  if (finding.state !== "managed") {
    return { op: "skip", item: finding.item, path: finding.path, reason: m("store-plan.08"), summary: `${m("store-plan.09", { path: finding.path })}` };
  }
  if (finding.item === "mcp_entry") {
    return { op: "json_remove", path: finding.path, pointer: ["mcpServers", "gbrain"], item: finding.item, summary: m("store-plan.10") };
  }
  if (finding.item === "instructions_block") {
    return { op: "block_remove", path: finding.path, id: "gbrain-dock-gbrain", style: "html", item: finding.item, summary: m("store-plan.11") };
  }
  return { op: "file_remove", path: finding.path, item: finding.item, summary: `${m("store-plan.12", { path: finding.path })}` };
}

/** The user's own entry replaced by gbrain-dock's (the mock only shows the plan, nothing is saved). */
function replaceSteps(harnessItem: HarnessItem, port: number): Step[] {
  const path = harnessItem.otherBrain?.path ?? `${harnessItem.target.root}/mcp.json`;
  return [{ op: "json_replace", path, pointer: ["mcpServers", "gbrain"], value: { type: "http", url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: "Bearer ***" } }, item: "mcp_entry", summary: m("store-plan.13") }];
}

export function buildMockPlan(harnessItem: HarnessItem, req: HarnessPlanRequest, port: number): Plan {
  const warnings: string[] = [];
  const steps = req.operation === "replace" ? replaceSteps(harnessItem, port) : req.operation === "install" ? installSteps(harnessItem, port, warnings) : harnessItem.findings.map(removeStep);
  return { harness: harnessItem.target.harness, target: harnessItem.target, operation: req.operation, steps, warnings };
}
