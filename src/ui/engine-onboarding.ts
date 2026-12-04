// Install flow and health watch for the engine adapter: thin calls to the engine's /onboarding/flow and /health routes.
// The engine owns the flow; the UI only starts it and reads its state (the onboarding page polls getFlow).

import type { EngineCalls, HttpMethod } from "./engine-calls.ts";
import { EngineCallError } from "./engine-calls.ts";
import { UiUnavailableError, type EngineAdapter, type FlowView, type HealthView } from "./types.ts";

export type FlowMethods = Pick<EngineAdapter, "getFlow" | "startFlow" | "getHealth" | "checkHealth" | "repairHealth">;

const FLOW_RUNNING_MESSAGE = "설치가 이미 진행 중입니다. 진행 상황은 초기 설정 화면에서 볼 수 있습니다.";

export function flowMethods(calls: EngineCalls): FlowMethods {
  // callRaw instead of call: already_running here means the install flow, not a maintenance run.
  async function send<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    const response = await calls.callRaw<T>(method, path, body);
    if (response.ok) return response.data as T;
    if (response.code === "not_implemented") throw new UiUnavailableError("자동 설치·상시 점검");
    if (response.code === "already_running") throw new EngineCallError("already_running", FLOW_RUNNING_MESSAGE);
    const message = response.error?.message ?? response.code;
    throw new EngineCallError(response.code, response.error?.hint ? `${message} (${response.error.hint})` : message);
  }

  return {
    getFlow: () => send<FlowView>("GET", "/onboarding/flow"),
    startFlow: (from) => send<FlowView>("POST", "/onboarding/flow/start", from ? { from } : {}),
    getHealth: () => send<HealthView>("GET", "/health"),
    checkHealth: () => send<HealthView>("POST", "/health/check", {}),
    repairHealth: () => send<FlowView>("POST", "/health/repair", {}),
  };
}
