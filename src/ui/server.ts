import { randomBytes } from "node:crypto";
import { ENGINE_TOKEN_HEADER } from "../core/contract.ts";
import { engineApiUrl, localUrl, LOOPBACK_HOST } from "../core/endpoints.ts";
import { makeCtx, type Ctx } from "../core/context.ts";
import { isTokenMatch } from "../core/token.ts";
import { addSessionCode, createSessionCodes, isAllowedLoopbackHost, isAllowedOrigin, jsonResponse, SESSION_CODE_PATH, sessionExchange } from "./session.ts";
import type { AppLog } from "../core/app-log.ts";
import { connectEngine, makeEngineClient } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";
import { createUiApi } from "./api.ts";
import { INDEX_HTML, UI_ASSETS, UI_LOCALES } from "./assets.ts";
import { interpolate, LANGUAGES, toLanguage, type Language } from "../core/i18n.ts";
import { createEngineAdapter } from "./engine-adapter.ts";
import { uninstallLabels } from "../core/uninstall-dialog.ts";
import { folderRoute } from "./server-folders.ts";
import { opsRoute } from "./server-ops.ts";
import { updateRoute } from "./server-update.ts";
import { adminRoute } from "./server-admin.ts";
import { brainRoute } from "./server-brains.ts";
import { firstSetupRoute } from "./server-first-setup.ts";
import { setupRoute } from "./server-setup.ts";
import { memoryRoute } from "./server-memory.ts";
import { backfillRoute } from "./server-backfill.ts";
import { featureRoute } from "./server-features.ts";
import { activityRoute } from "./server-activity.ts";
import { windowRoute } from "./server-window.ts";
import { summaryRoute } from "./server-summary.ts";
import { feedbackRoute } from "./server-feedback.ts";
import { llmModelsRoute } from "./server-llm-models.ts";
import { takeRequestedView } from "./view-request.ts";
import type { EngineAdapter, FlowStepId, HarnessApplyRequest, HarnessPlanRequest, LegacyNoticeAnswer, LlmForm, SettingsPatch } from "./types.ts";
import { errorMessage } from "../core/errors.ts";
import { VERSION } from "../version.ts";
import { DISPLAY_NAME, PRODUCT_NAME } from "../core/product.ts";
import { m } from "../core/i18n.ts";

/** Placeholder in index.html: the token only for the made-up data of the mock screen, else empty. */
const TOKEN_PLACEHOLDER = "__GBRAIN_DOCK_TOKEN__";
const TOKEN_HEADER_PLACEHOLDER = "__GBRAIN_DOCK_TOKEN_HEADER__";
const VERSION_PLACEHOLDER = "__GBRAIN_DOCK_VERSION__";
const PRODUCT_PLACEHOLDER = "__GBRAIN_DOCK_PRODUCT__";
const LANG_PLACEHOLDER = "__GBRAIN_DOCK_LANG__";
const I18N_PLACEHOLDER = "<!--__GBRAIN_DOCK_I18N__-->";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** index.html in one language: {{key}} filled in, and the strings handed to the page's modules (see assets/ui/i18n.js). */
export function localizeIndex(html: string, preference: Language): string {
  const lang = toLanguage(preference);
  const strings = UI_LOCALES[lang];
  const fallback = UI_LOCALES.en;
  const text = (key: string) => interpolate(strings[key] ?? fallback[key] ?? key, { product: DISPLAY_NAME });
  const boot = { lang, preference, strings, fallback: lang === "en" ? {} : fallback, languages: LANGUAGES };
  // "<" is escaped so no string can close the script element.
  const script = `<script>window.__GBRAIN_DOCK_I18N__ = ${JSON.stringify(boot).replace(/</g, "\\u003c")};</script>`;
  return html
    .replaceAll(LANG_PLACEHOLDER, lang)
    .replace(/\{\{([\w.-]+)\}\}/g, (_whole, key: string) => escapeHtml(text(key)))
    .replace(I18N_PLACEHOLDER, () => script);
}

export interface UiHandlerOptions {
  api: EngineAdapter;
  /** Value every /api request must carry in ENGINE_TOKEN_HEADER; the page gets it for a one-time code. */
  token: string;
  /** Put the token into the page itself: the mock screen only. */
  isTokenInPage?: boolean;
  /** Port the handler is reached on (for Host and Origin checks). */
  port: () => number;
  /** log writer: failed UI requests are recorded with their path and code. */
  log?: AppLog;
}

export interface UiServerOptions {
  port?: number;
  adapter: EngineAdapter;
  token?: string;
  isTokenInPage?: boolean;
}

export interface UiServerHandle {
  url: string;
  port: number;
  token: string;
  /** The address with a one-time code, for whoever started this server. */
  openUrl: () => string;
  stop: () => void;
}

async function readJsonBody<T>(req: Request): Promise<T> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error(m("server.01"));
  }
  return (await req.json()) as T;
}

function errorResponse(err: unknown): Response {
  const message = errorMessage(err);
  const code = err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string" ? (err as { code: string }).code : "bad_request";
  const status = code === "not_available" ? 501 : code === "engine_unreachable" ? 503 : code === "already_running" ? 409 : code === "not_found" ? 404 : 400;
  return jsonResponse({ ok: false, code, error: message }, status);
}

/**
 * Request handler for the management UI: static pages plus /api/* routes over an EngineAdapter.
 * Every /api request but the code exchange (session.ts) needs ENGINE_TOKEN_HEADER; mutations additionally need a loopback Origin and a JSON body.
 */
export function createUiHandler(opts: UiHandlerOptions, codes = createSessionCodes()): (req: Request) => Promise<Response> {
  const { api, token } = opts;
  const renderedHtml = INDEX_HTML.replaceAll(PRODUCT_PLACEHOLDER, DISPLAY_NAME).replaceAll(TOKEN_PLACEHOLDER, opts.isTokenInPage ? token : "")
    .replaceAll(TOKEN_HEADER_PLACEHOLDER, ENGINE_TOKEN_HEADER)
    .replaceAll(VERSION_PLACEHOLDER, VERSION);
  const pages = new Map<Language, string>();
  const page = (lang: Language) => pages.get(lang) ?? pages.set(lang, localizeIndex(renderedHtml, lang)).get(lang)!;
  const pageLanguage = async (): Promise<Language> => api.getSettings().then((settings) => settings.language).catch(() => "system");

  return async (req) => {
    const port = opts.port();
    if (!isAllowedLoopbackHost(req.headers.get("host"), port)) {
      return jsonResponse({ ok: false, code: "forbidden_host", error: "Forbidden host" }, 403);
    }

    const { pathname } = new URL(req.url);
    const method = req.method.toUpperCase();

    if (method === "GET") {
      if (pathname === "/" || pathname === "/index.html") {
        return new Response(page(await pageLanguage()), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Frame-Options": "DENY",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          },
        });
      }
      if (pathname === "/uninstall-labels.js") {
        return new Response(`export const UNINSTALL_LABELS = ${JSON.stringify(uninstallLabels())};\n`, {
          headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      const asset = Object.hasOwn(UI_ASSETS, pathname) ? UI_ASSETS[pathname] : undefined;
      if (asset) {
        return new Response(asset.body, { headers: { "Content-Type": asset.contentType, "Cache-Control": "no-store" } });
      }
    }

    if (!pathname.startsWith("/api/")) {
      return jsonResponse({ ok: false, code: "not_found", error: "Not found" }, 404);
    }
    const handed = await sessionExchange(req, pathname, { codes, token, port });
    if (handed) return handed;
    if (!isTokenMatch(req.headers.get(ENGINE_TOKEN_HEADER), token)) {
      return jsonResponse({ ok: false, code: "unauthorized", error: `${ENGINE_TOKEN_HEADER} ${m("server.02")}` }, 401);
    }
    const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    if (isMutation && !isAllowedOrigin(req.headers.get("origin"), port)) {
      return jsonResponse({ ok: false, code: "forbidden_origin", error: m("server.03") }, 403);
    }

    if (method === "POST" && pathname === SESSION_CODE_PATH) return jsonResponse({ ok: true, data: { code: codes.issue() } });

    try {
      if (method === "GET" && pathname === "/api/features") {
        return jsonResponse({ ok: true, data: await api.getFeatures() });
      }
      if (method === "GET" && pathname === "/api/status") {
        return jsonResponse({ ok: true, data: await api.getStatus() });
      }
      if (method === "POST" && pathname === "/api/server/control") {
        const body = await readJsonBody<{ action: "start" | "restart" }>(req);
        if (!["start", "restart"].includes(body.action)) throw new Error(m("server-routes.start-restart"));
        return jsonResponse({ ok: true, data: await api.controlServer(body.action) });
      }
      const ops = await opsRoute(api, method, pathname, new URL(req.url).searchParams, () => readJsonBody(req));
      if (ops) return jsonResponse({ ok: true, ...ops });
      if (method === "POST" && pathname === "/api/logs/export") {
        await readJsonBody<Record<string, never>>(req);
        const { filename, body } = await api.exportLogs();
        return new Response(body, { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
      }
      const summary = await summaryRoute(api, method, pathname, new URL(req.url).searchParams, () => readJsonBody(req));
      if (summary) return jsonResponse({ ok: true, ...summary });
      const brains = await brainRoute(api, method, pathname, new URL(req.url).searchParams, () => readJsonBody(req));
      if (brains) return jsonResponse({ ok: true, ...brains });
      const firstSetup = await firstSetupRoute(api, method, pathname, () => readJsonBody(req));
      if (firstSetup) return jsonResponse({ ok: true, ...firstSetup });
      const admin = await adminRoute(api, method, pathname, new URL(req.url).search, () => readJsonBody(req));
      if (admin) return jsonResponse({ ok: true, ...admin });
      const setup = await setupRoute(api, method, pathname, () => readJsonBody(req));
      if (setup) return jsonResponse({ ok: true, ...setup });
      const memory = await memoryRoute(api, method, pathname, new URL(req.url).searchParams, () => readJsonBody(req));
      if (memory) return jsonResponse({ ok: true, ...memory });
      const feedback = await feedbackRoute(api, method, pathname, () => readJsonBody(req));
      if (feedback) return jsonResponse({ ok: true, ...feedback });
      if (method === "GET" && pathname === "/api/ui/requested-view") return jsonResponse({ ok: true, data: { view: takeRequestedView(), dockVersion: VERSION } });
      const backfill = await backfillRoute(api, method, pathname, new URL(req.url).searchParams, () => readJsonBody(req));
      if (backfill) return jsonResponse({ ok: true, ...backfill });
      const activity = await activityRoute(api, method, pathname, () => readJsonBody(req));
      if (activity) return jsonResponse({ ok: true, ...activity });
      const appWindow = await windowRoute(api, method, pathname, () => readJsonBody(req));
      if (appWindow) return jsonResponse({ ok: true, ...appWindow });

      if (method === "GET" && pathname === "/api/onboarding") {
        return jsonResponse({ ok: true, data: await api.getOnboarding() });
      }
      if (method === "POST" && pathname === "/api/onboarding/apikey") {
        const body = await readJsonBody<{ apiKey: string }>(req);
        return jsonResponse({ ok: true, data: await api.saveApiKey(body.apiKey) });
      }
      // POST so the loopback Origin check applies; jsonResponse already sends Cache-Control: no-store.
      if (method === "POST" && pathname === "/api/apikey/reveal") {
        await readJsonBody<Record<string, never>>(req);
        return jsonResponse({ ok: true, data: await api.revealApiKey() });
      }
      if (method === "GET" && pathname === "/api/llm") {
        return jsonResponse({ ok: true, data: await api.getLlm() });
      }
      const llmModels = await llmModelsRoute(api, method, pathname, () => readJsonBody(req));
      if (llmModels) return jsonResponse({ ok: true, ...llmModels });
      if (method === "POST" && pathname === "/api/llm/test") {
        return jsonResponse({ ok: true, data: await api.testLlm(await readJsonBody<LlmForm>(req)) });
      }
      if (method === "PUT" && pathname === "/api/llm") {
        return jsonResponse({ ok: true, data: await api.saveLlm(await readJsonBody<LlmForm>(req)) });
      }
      if (method === "POST" && pathname === "/api/onboarding/doctor") {
        await readJsonBody<Record<string, never>>(req);
        return jsonResponse({ ok: true, data: await api.runDoctor() });
      }
      if (method === "POST" && pathname === "/api/onboarding/install") {
        await readJsonBody<Record<string, never>>(req);
        return jsonResponse({ ok: true, data: await api.runSetupInstall() });
      }
      if (method === "GET" && pathname === "/api/onboarding/flow") {
        return jsonResponse({ ok: true, data: await api.getFlow() });
      }
      if (method === "POST" && pathname === "/api/onboarding/flow") {
        const body = await readJsonBody<{ from?: unknown }>(req);
        if (body.from !== undefined && typeof body.from !== "string") throw new Error(m("server.05"));
        return jsonResponse({ ok: true, data: await api.startFlow(body.from as FlowStepId | undefined) });
      }

      if (method === "GET" && pathname === "/api/health") {
        return jsonResponse({ ok: true, data: await api.getHealth() });
      }
      if (method === "POST" && pathname === "/api/health/check") {
        await readJsonBody<Record<string, never>>(req);
        return jsonResponse({ ok: true, data: await api.checkHealth() });
      }
      if (method === "POST" && pathname === "/api/health/repair") {
        await readJsonBody<Record<string, never>>(req);
        return jsonResponse({ ok: true, data: await api.repairHealth() });
      }

      if (method === "GET" && pathname === "/api/harnesses") {
        return jsonResponse({ ok: true, data: await api.listHarnesses(new URL(req.url).searchParams.has("refresh")) });
      }
      if (method === "POST" && pathname === "/api/harnesses/plan") {
        const body = await readJsonBody<HarnessPlanRequest>(req);
        return jsonResponse({ ok: true, data: await api.planHarness(body) });
      }
      if (method === "GET" && pathname === "/api/harnesses/legacy-notice") {
        return jsonResponse({ ok: true, data: await api.getLegacyNotice() });
      }
      if (method === "POST" && pathname === "/api/harnesses/legacy-notice/answer") {
        return jsonResponse({ ok: true, data: await api.answerLegacyNotice(await readJsonBody<LegacyNoticeAnswer>(req)) });
      }
      if (method === "POST" && pathname === "/api/harnesses/apply") {
        const body = await readJsonBody<HarnessApplyRequest>(req);
        return jsonResponse({ ok: true, data: await api.applyHarness(body) });
      }

      const folders = await folderRoute(api, method, pathname, () => readJsonBody(req));
      if (folders) return jsonResponse({ ok: true, ...folders });


      if (method === "GET" && pathname === "/api/capture") {
        return jsonResponse({ ok: true, data: await api.getCapture({ worklogs: new URL(req.url).searchParams.get("worklogs") !== "0" }) });
      }
      if (method === "GET" && pathname === "/api/worklogs") {
        const params = new URL(req.url).searchParams;
        const limit = Number(params.get("limit"));
        return jsonResponse({ ok: true, data: await api.getWorklogs({ limit: limit > 0 ? limit : undefined, offset: Number(params.get("offset")) || 0 }) });
      }
      if (method === "GET" && pathname === "/api/worklogs/page") {
        const params = new URL(req.url).searchParams;
        return jsonResponse({ ok: true, data: await api.getWorklog(params.get("date") ?? "", params.get("id") ?? "") });
      }
      if (method === "POST" && pathname === "/api/capture") {
        const body = await readJsonBody<Record<string, unknown>>(req);
        return jsonResponse({ ok: true, data: await api.updateCapture(body) });
      }

      const features = await featureRoute(api, method, pathname, () => readJsonBody(req));
      if (features) return jsonResponse({ ok: true, ...features });

      const updates = await updateRoute(api, method, pathname, () => readJsonBody(req));
      if (updates) return jsonResponse({ ok: true, ...updates });


      if (method === "GET" && pathname === "/api/settings") {
        return jsonResponse({ ok: true, data: await api.getSettings() });
      }
      if (method === "POST" && pathname === "/api/settings") {
        const body = await readJsonBody<SettingsPatch>(req);
        return jsonResponse({ ok: true, data: await api.saveSettings(body) });
      }

      return jsonResponse({ ok: false, code: "not_found", error: "Not found" }, 404);
    } catch (err) {
      // The page gets the error as a result; the line in the log says what failed.
      const failed = errorResponse(err);
      // Bad input and coded engine answers are shown by the page (warn); a programming error keeps its stack (error).
      const isBug = err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError;
      if (!isBug) opts.log?.warn("ui", `${method} ${pathname} -> ${failed.status}: ${errorMessage(err)}`);
      else opts.log?.error("ui", `${method} ${pathname} -> ${failed.status}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      return failed;
    }
  };
}

/**
 * UI mount for `gbrain-dock serve`: the UI shares the engine API port (config.uiPort) and token,
 * and its adapter calls the engine handler in-process (no extra socket).
 */
export function serveUiMount(ctx: Ctx, token: string, log?: AppLog): (engine: (req: Request) => Promise<Response>) => (req: Request) => Promise<Response> {
  return (engine) => {
    const inProcess: FetchLike = (url, init) => engine(new Request(url, init));
    const client = makeEngineClient(engineApiUrl(ctx.config.uiPort), token, inProcess);
    const api = createUiApi(createEngineAdapter({ ctx, client }));
    return createUiHandler({ api, token, port: () => ctx.config.uiPort, log });
  };
}

/**
 * Standalone UI server strictly bound to 127.0.0.1 (mock mode or development against a running `gbrain-dock serve`).
 * The product path is `gbrain-dock serve`, which mounts the same handler on config.uiPort.
 */
export function startUiServer(opts: UiServerOptions): UiServerHandle {
  const token = opts.token ?? randomBytes(32).toString("hex");
  const api = createUiApi(opts.adapter);
  let boundPort = opts.port ?? 3132;
  const codes = createSessionCodes();
  const handler = createUiHandler({ api, token, port: () => boundPort, isTokenInPage: opts.isTokenInPage }, codes);
  const server = Bun.serve({ hostname: LOOPBACK_HOST, port: boundPort, fetch: handler });
  boundPort = server.port ?? boundPort;
  return {
    url: localUrl(boundPort),
    port: boundPort,
    token,
    openUrl: () => addSessionCode(localUrl(boundPort), codes.issue()),
    stop: () => server.stop(true),
  };
}

/** Loads the mock store (--first-run: fresh install, --healthy: no problems or notices) through a computed specifier so the bundler leaves it out of the compiled executable. */
async function loadMockAdapter(firstRun: boolean, isHealthy: boolean): Promise<EngineAdapter> {
  const mockStoreSpecifier = new URL("./mock/store-healthy.ts", import.meta.url).href;
  const { loadMockStore } = (await import(mockStoreSpecifier)) as typeof import("./mock/store-healthy.ts");
  return loadMockStore({ firstRun, isHealthy });
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : undefined;
  };
  const port = Number(flag("--port") ?? 3132);
  const isMock = args.includes("--mock");
  let adapter: EngineAdapter;
  if (isMock) {
    adapter = await loadMockAdapter(args.includes("--first-run"), args.includes("--healthy"));
  } else {
    const ctx = makeCtx({ home: flag("--home") });
    const client = await connectEngine(ctx);
    if (!client) {
      console.error("gbrain-dock serve is not running for this home; start it (the UI is then on its uiPort) or pass --mock");
      process.exit(1);
    }
    adapter = createEngineAdapter({ ctx, client });
  }
  const handle = startUiServer({ port, adapter, isTokenInPage: isMock });
  console.log(`${PRODUCT_NAME} UI (${isMock ? "mock" : "engine"}) listening on ${isMock ? handle.url : handle.openUrl()}`);
}
