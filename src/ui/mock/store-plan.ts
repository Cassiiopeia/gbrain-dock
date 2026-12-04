// Mock harness plans: the same step shapes the real modules return, built from the mock findings.

import type { Plan, Step } from "../../harness/types.ts";
import type { HarnessItem, HarnessPlanRequest } from "../types.ts";

function mcpStep(root: string, port: number): Step {
  return {
    op: "json_set",
    path: `${root}/mcp.json`,
    pointer: ["mcpServers", "gbrain"],
    value: { url: `http://127.0.0.1:${port}/mcp`, bearer: "<managed-token>" },
    item: "mcp_entry",
    summary: `MCP 서버 엔트리 등록 (127.0.0.1:${port}/mcp)`,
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
      summary: "자동 회상/세션 캡처 확장 파일 생성",
    },
    {
      op: "block_upsert",
      path: `${root}/AGENTS.md`,
      id: "gbrain-dock-gbrain",
      style: "html",
      body: "세션 시작 시 gbrain MCP context_pack을 우선 조회한다.",
      item: "instructions_block",
      summary: "지침 블록(gbrain-dock-gbrain) 추가/갱신",
    },
  ];
}

function installSteps(item: HarnessItem, port: number, warnings: string[]): Step[] {
  const root = item.target.root;
  const steps: Step[] = [mcpStep(root, port), ...(item.verification !== "mcp_only" ? extensionSteps(root) : [])];
  if (item.connection === "modified") {
    steps.push({ op: "skip", item: "instructions_block", path: `${root}/AGENTS.md`, reason: "사용자가 직접 수정한 영역이므로 건너뜀", summary: "수동 수정된 AGENTS.md 블록 보존" });
    warnings.push("직접 수정된 지침 블록이 있어 자동 덮어쓰기를 건너뜁니다.");
  }
  return steps;
}

function removeStep(finding: HarnessItem["findings"][number]): Step {
  if (finding.state !== "managed") {
    return { op: "skip", item: finding.item, path: finding.path, reason: "pgb가 소유하지 않은 항목이므로 유지", summary: `사용자/공식 항목 보존 (${finding.path})` };
  }
  if (finding.item === "mcp_entry") {
    return { op: "json_remove", path: finding.path, pointer: ["mcpServers", "gbrain"], item: finding.item, summary: "관리 중인 MCP 엔트리 제거" };
  }
  if (finding.item === "instructions_block") {
    return { op: "block_remove", path: finding.path, id: "gbrain-dock-gbrain", style: "html", item: finding.item, summary: "gbrain-dock 지침 블록 제거" };
  }
  return { op: "file_remove", path: finding.path, item: finding.item, summary: `관리 파일 제거 (${finding.path})` };
}

export function buildMockPlan(harnessItem: HarnessItem, req: HarnessPlanRequest, port: number): Plan {
  const warnings: string[] = [];
  const steps = req.operation === "install" ? installSteps(harnessItem, port, warnings) : harnessItem.findings.map(removeStep);
  return { harness: harnessItem.target.harness, target: harnessItem.target, operation: req.operation, steps, warnings };
}
