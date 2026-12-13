// Settings section for closed networks: proxy, CA file, certificate checks, npm registry, Ollama (download source,
// address, remote) and the update source with its optional token. Saved on its own.

import { esc, runAction, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { rowHtml, sectionHtml, toggleHtml } from "./set-rows.js";

const input = (id, value, { type = "text", placeholder = "" } = {}) => `<input id="${id}" class="input mono wide" type="${type}" value="${esc(value ?? "")}" placeholder="${esc(placeholder)}">`;

export function networkSectionHtml(settings) {
  const network = settings.network ?? {};
  return sectionHtml({ title: t("settings.01"), id: "set-sec-network" }, [
    rowHtml({ label: t("settings.02"), forId: "set-proxy", control: input("set-proxy", network.proxy, { type: "url", placeholder: t("settings.03") }) }),
    rowHtml({ label: t("settings.04"), forId: "set-noproxy", control: input("set-noproxy", network.noProxy, { placeholder: ".corp.example.com,10.0.0.0" }) }),
    rowHtml({ label: t("settings.05"), forId: "set-cafile", control: input("set-cafile", network.caFile) }),
    rowHtml({ label: t("settings.09"), help: t("settings.10"), control: toggleHtml("set-verifytls", network.verifyTls, t("settings.09")) }),
    rowHtml({ label: t("settings.06"), forId: "set-npm", control: input("set-npm", network.npmRegistry, { type: "url", placeholder: t("settings.07") }) }),
    rowHtml({ label: t("settings.08"), forId: "set-ollama-src", control: input("set-ollama-src", network.ollamaReleaseUrl, { type: "url" }) }),
    rowHtml({ label: t("settings.ollamaUrl"), forId: "set-ollama-url", control: input("set-ollama-url", network.ollamaUrl, { type: "url", placeholder: "http://127.0.0.1:11434" }) }),
    rowHtml({ label: t("settings.ollamaRemote"), help: t("settings.ollamaRemoteHint"), control: toggleHtml("set-ollama-remote", network.ollamaRemote, t("settings.ollamaRemote")) }),
    rowHtml({ label: t("settings.externalChecks"), help: t("settings.externalChecksHint"), control: toggleHtml("set-external", settings.externalChecks, t("settings.externalChecks")) }),
    rowHtml({ label: t("settings.15"), forId: "set-upd-src", control: input("set-upd-src", settings.updateSource, { type: "url", placeholder: t("settings.16") }) }),
    rowHtml({ label: `${t("settings.17")} ${settings.hasUpdateToken ? t("settings.25") : t("settings.26")}`, forId: "set-upd-tok", control: `<input id="set-upd-tok" class="input mono wide" type="password" autocomplete="off" placeholder="${esc(settings.hasUpdateToken ? t("settings.27") : t("settings.28"))}">` }),
    `<div class="set-row set-row-end"><button id="set-network-save" class="btn btn-primary btn-sm" type="button">${t("settings.19")}</button></div>`,
  ]);
}

export function bindNetworkSection(root) {
  const button = root.querySelector("#set-network-save");
  const value = (id) => root.querySelector(id).value;
  button?.addEventListener("click", () =>
    withBusy(button, () =>
      runAction("/api/settings", {
        body: JSON.stringify({
          updateSource: value("#set-upd-src") || null,
          externalChecks: root.querySelector("#set-external").checked,
          updateToken: value("#set-upd-tok") || undefined,
          network: {
            proxy: value("#set-proxy"),
            noProxy: value("#set-noproxy"),
            caFile: value("#set-cafile"),
            npmRegistry: value("#set-npm"),
            ollamaReleaseUrl: value("#set-ollama-src"),
            ollamaUrl: value("#set-ollama-url"),
            ollamaRemote: root.querySelector("#set-ollama-remote").checked,
            verifyTls: root.querySelector("#set-verifytls").checked,
          },
        }),
        successMessage: t("settings.23"),
      }),
    ),
  );
}
