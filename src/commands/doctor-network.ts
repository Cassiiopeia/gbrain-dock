// doctor: which company-network settings are active, each tried once with the same proxy and TLS settings the app uses.

import { existsSync } from "node:fs";
import type { Ctx } from "../core/context.ts";
import { isAbsolutePath } from "../core/gbrain-source.ts";
import type { DoctorCheck } from "./doctor.ts";
import { GBRAIN_SOURCE_HOST, ollamaReleaseUrl, PUBLIC_NPM_REGISTRY } from "../core/endpoints.ts";
import { errorMessage } from "../core/errors.ts";
import { netFetch, type NetFetch } from "../core/network.ts";

const PROBE_TIMEOUT_MS = 5_000;
const PROXY_LOGIN_REQUIRED = 407;

/** A proxy address with its login removed, safe to print. */
const withoutLogin = (address: string) => address.replace(/\/\/[^/\s]*@/g, "//");

/** The proxy Bun's fetch takes from the environment when network.proxy is empty. */
const environmentProxy = (env: Record<string, string | undefined>) => env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || null;

/** HEAD only: a mirrored Ollama archive is large. Any HTTP answer but a proxy login demand means the address is reachable. */
async function reach(fetchImpl: NetFetch, id: string, label: string, url: string, fix: string): Promise<DoctorCheck> {
  try {
    const response = await fetchImpl(url, { method: "HEAD", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    const isOk = response.status !== PROXY_LOGIN_REQUIRED;
    return { id, label, ok: isOk, detail: `${withoutLogin(url)} answers (HTTP ${response.status})`, fix: isOk ? null : fix };
  } catch (error) {
    return { id, label, ok: false, detail: `${withoutLogin(url)} not reachable: ${withoutLogin(errorMessage(error))}`, fix };
  }
}

/** gbrain.installSource is either an address or a file on this computer. */
async function reachSource(fetchImpl: NetFetch, source: string): Promise<DoctorCheck> {
  const fix = "check gbrain.installSource (the gbrain source .tar.gz)";
  if (!isAbsolutePath(source)) return reach(fetchImpl, "net-gbrain-source", "gbrain install source", source, fix);
  const isPresent = existsSync(source);
  return { id: "net-gbrain-source", label: "gbrain install source", ok: isPresent, detail: `${source} ${isPresent ? "exists" : "not found"}`, fix: isPresent ? null : fix };
}

export async function networkSettingChecks(ctx: Ctx, fetchImpl: NetFetch = netFetch(ctx.config), env: Record<string, string | undefined> = process.env): Promise<DoctorCheck[]> {
  const { network, ollama, update, paths, gbrain } = ctx.config;
  const checks: Promise<DoctorCheck>[] = [];
  const registry = network.npmRegistry ?? PUBLIC_NPM_REGISTRY;
  if (network.proxy) checks.push(reach(fetchImpl, "net-proxy", `proxy ${withoutLogin(network.proxy)}`, registry, "check network.proxy (login as http://user:password@host:port)"));
  const inheritedProxy = network.proxy ? null : environmentProxy(env);
  if (inheritedProxy) checks.push(reach(fetchImpl, "net-proxy", `proxy ${withoutLogin(inheritedProxy)} (environment)`, registry, "check the HTTPS_PROXY environment variable, or set network.proxy"));
  // Behind a proxy the registry can answer while GitHub, which gbrain comes from, is refused.
  if ((network.proxy || inheritedProxy) && !gbrain.installSource) checks.push(reach(fetchImpl, "net-github", "GitHub (gbrain download)", GBRAIN_SOURCE_HOST, "allow github.com on the proxy, or set gbrain.installSource"));
  if (network.npmRegistry) checks.push(reach(fetchImpl, "net-npm-mirror", "npm mirror", network.npmRegistry, "check network.npmRegistry"));
  if (ollama.releaseUrl !== ollamaReleaseUrl()) checks.push(reach(fetchImpl, "net-ollama-mirror", "Ollama download mirror", ollama.releaseUrl, "check ollama.releaseUrl"));
  if (update.source) checks.push(reach(fetchImpl, "net-update-feed", "update feed", update.source, "check update.source"));
  if (gbrain.installSource) checks.push(reachSource(fetchImpl, gbrain.installSource));
  const tried = await Promise.all(checks);
  const active = [network.proxy && "proxy", inheritedProxy && "proxy from the environment", network.noProxy && "noProxy", paths.caFile && "extra CA", !network.verifyTls && "TLS verification OFF", network.npmRegistry && "npm mirror", gbrain.installSource && "gbrain install source", !update.check && "update checks off"].filter(Boolean);
  return [{ id: "network", label: "network settings", ok: true, detail: active.length ? `active: ${active.join(", ")}` : "no proxy, CA or mirror set", fix: null }, ...tried];
}
