// One step of the first-run guide. Steps come from the engine's registry: any step is drawn from its title, text and
// asked fields, so a newly registered one needs nothing here. Only the search choice, picking AI tools and offering them the team store
// have their own forms. Nothing runs until its button is pressed.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";
import { applyEmbeddingEvent, checkedSelection, embeddingChoiceHtml, loadEmbeddingChoice, startingSelection } from "./embedding-choice.js";

const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });
const runStep = (mode, step, answers) => post("/api/setup/step", { mode, step, ...(answers ? { answers } : {}) });

const advanced = (body) => `<details class="guide-more"><summary>${t("guide.advanced")}</summary><div>${body}</div></details>`;

function fieldHtml(field) {
  const id = `guide-field-${field.name}`;
  const optional = field.optional ? ` <span class="muted">${t("guide.optional")}</span>` : "";
  const head = `<label for="${esc(id)}">${esc(field.label)}${optional}</label>`;
  if (field.kind === "file")
    return `<div class="field">${head}
      <div class="guide-file">
        <input id="${esc(id)}-file" class="sr-only" type="file" accept=".json,application/json" data-file-for="${esc(id)}">
        <label class="btn btn-sm" for="${esc(id)}-file">${t("guide.chooseFile")}</label>
        <span class="muted" data-file-name></span>
      </div>
      <textarea id="${esc(id)}" class="input mono guide-paste" rows="4" spellcheck="false" autocomplete="off" data-field="${esc(field.name)}" placeholder="${esc(t("guide.paste"))}"></textarea></div>`;
  const type = field.kind === "secret" ? "password" : "text";
  return `<div class="field">${head}<input id="${esc(id)}" class="input" type="${type}" autocomplete="off" data-field="${esc(field.name)}"></div>`;
}

function answersOf(body) {
  const answers = {};
  for (const input of body.querySelectorAll("[data-field]")) if (input.value.trim()) answers[input.dataset.field] = input.value.trim();
  return Object.keys(answers).length ? answers : undefined;
}

const busyHtml = () => `<div class="guide-busy" role="status"><div class="progress"><div class="progress-fill progress-indeterminate"></div></div><p class="muted">${t("guide.working")}</p></div>`;

/** Runs `work` with the controls locked; `work` returns { status, detail }. The outcome is shown under the form. */
async function attempt(body, env, work) {
  const note = body.querySelector("[data-note]");
  const controls = [...body.querySelectorAll("button, input, textarea")];
  controls.forEach((control) => (control.disabled = true));
  note.innerHTML = busyHtml();
  let outcome;
  try {
    outcome = await work();
  } catch (error) {
    // Shown under the form, where the person can correct the input and try again.
    outcome = { status: "failed", detail: error.message, code: error.code };
  }
  if (!body.isConnected) return;
  controls.forEach((control) => (control.disabled = false));
  if (outcome.status === "done" || outcome.status === "already") return env.done(outcome);
  const text = outcome.status === "needs_input" ? t("guide.fillIn") : outcome.detail;
  const flow = outcome.code === "already_running" ? `<button class="btn btn-sm" type="button" data-show-progress>${t("guide.showProgress")}</button>` : "";
  note.innerHTML = `<p class="guide-error" role="alert">${esc(text)}</p>${flow}`;
  note.querySelector("[data-show-progress]")?.addEventListener("click", env.showProgress);
}

function actionsHtml(step, primary) {
  return `<div data-note></div>
    <div class="guide-actions">
      ${step.optional ? `<button class="btn btn-ghost" type="button" data-skip>${t("guide.skipStep")}</button>` : ""}
      <button class="btn btn-primary" type="submit">${primary}</button>
    </div>`;
}

/** Shows where a chosen or pasted invite leads before joining; its key is never shown again. */
function bindInvite(body) {
  const area = body.querySelector('textarea[data-field="invite"]');
  if (!area) return;
  const preview = body.querySelector("[data-invite-preview]");
  const picker = body.querySelector("[data-file-for]");
  const fileName = body.querySelector("[data-file-name]");
  const submit = body.querySelector('[type="submit"]');
  let revision = 0;
  // File reads and server checks share one revision so the latest input always wins.
  const check = async (file) => {
    const mine = ++revision;
    preview.replaceChildren();
    fileName.textContent = file?.name ?? "";
    picker.value = "";
    submit.disabled = Boolean(file);
    if (file) {
      area.value = "";
      try {
        if (file.size > 16_384) throw new RangeError();
        const text = await file.text();
        if (mine !== revision || !body.isConnected) return;
        area.value = text;
      } catch {
        if (mine !== revision || !body.isConnected) return;
        preview.innerHTML = `<p class="guide-error" role="alert">${esc(t("guide.fileError"))}</p>`;
        return;
      } finally {
        if (mine === revision) submit.disabled = false;
      }
    }
    if (!area.value.trim()) return;
    let html;
    try {
      const { name, url } = await post("/api/brains/invite/check", { text: area.value });
      html = `<p class="guide-ok">${esc(t("guide.inviteFor", { name }))}</p>${advanced(`<p class="mono">${esc(url)}</p>`)}`;
    } catch (error) {
      html = `<p class="guide-error" role="alert">${esc(error.message)}</p>`;
    }
    if (mine === revision && body.isConnected) preview.innerHTML = html;
  };
  area.addEventListener("input", () => void check());
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    if (file) void check(file);
  });
}

function formStep(body, env) {
  const { mode, step } = env;
  const isInvite = step.ask.some((field) => field.name === "invite");
  const extra = step.ask.some((field) => field.name === "apiKey") ? advanced(`<p class="muted">${t("guide.otherAiHelp")}</p><button class="btn btn-sm" type="button" data-other-ai>${t("guide.otherAi")}</button>`) : "";
  body.innerHTML = `<form class="guide-form" novalidate>
      ${step.ask.map(fieldHtml).join("")}
      ${step.ask.some((field) => field.name === "apiKey") ? `<p class="muted">${t("guide.keyHelp")}</p>` : ""}
      ${isInvite ? `<div data-invite-preview aria-live="polite"></div>` : ""}
      ${extra}
      ${actionsHtml(step, isInvite ? t("guide.join") : t("guide.start"))}
    </form>`;
  bindInvite(body);
  // An error belongs to the values that caused it: it goes away as soon as one of them changes.
  const clearNote = () => body.querySelector("[data-note]").replaceChildren();
  body.querySelector("form").addEventListener("input", clearNote);
  body.querySelector("form").addEventListener("change", clearNote);
  body.querySelector("[data-other-ai]")?.addEventListener("click", env.showProgress);
  body.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.currentTarget.querySelector('[type="submit"]').disabled) return;
    void attempt(body, env, async () => {
      const answers = answersOf(body);
      const outcome = await runStep(mode.id, step.id, answers);
      // The invite holds a key: it leaves the page once it is used.
      if (outcome.status === "done") body.querySelectorAll("textarea, input[type=password]").forEach((input) => (input.value = ""));
      if (outcome.status === "done" && answers?.invite) env.joined(await latestStore());
      return outcome;
    });
  });
}

async function latestStore() {
  const { teamStores } = await apiFetch("/api/setup/detect");
  return teamStores.at(-1) ?? null;
}

/** The detected AI tools, ticked. Ticked ones are connected; unticked ones are recorded as off so later runs leave them. */
async function toolsStep(body, env) {
  body.innerHTML = busyHtml();
  let items;
  try {
    items = await apiFetch("/api/harnesses");
  } catch (error) {
    if (!body.isConnected) return;
    body.innerHTML = `<p class="guide-error" role="alert">${esc(error.message)}</p><div class="guide-actions"><button class="btn" type="button" data-skip>${t("guide.skipStep")}</button></div>`;
    return;
  }
  if (!body.isConnected) return;
  const connected = (item) => item.connection !== "not_connected";
  const rows = items.map((item, index) => `
      <label class="guide-check"><input type="checkbox" data-tool="${index}" checked ${connected(item) ? "disabled" : ""}>
        <span>${esc(item.target.label)}</span>${connected(item) ? `<span class="pill pill-ok">${t("guide.connected")}</span>` : ""}</label>`);
  body.innerHTML = `<form class="guide-form">
      ${items.length ? `<div class="guide-checks">${rows.join("")}</div>` : `<p class="muted">${t("guide.noTools")}</p>`}
      ${items.length ? `<p class="muted">${t("guide.toolsFilesNote")}</p>` : ""}
      ${actionsHtml(env.step, t("guide.connectTicked"))}
    </form>`;
  body.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const ticked = new Set([...body.querySelectorAll("[data-tool]:checked")].map((box) => Number(box.dataset.tool)));
    void attempt(body, env, async () => {
      let count = 0;
      for (const [index, item] of items.entries()) {
        if (connected(item)) continue;
        const operation = ticked.has(index) ? "install" : "remove";
        await post("/api/harnesses/apply", { harness: item.target.harness, targetId: item.target.id, operation, confirmed: true });
        if (operation === "install") count++;
      }
      return { status: "done", detail: t("guide.toolsDone", { count: count + items.filter(connected).length }) };
    });
  });
}

/** Offering the team store writes its key into the AI tools' own settings files: the files are listed first. */
async function teamToolsStep(body, env) {
  body.innerHTML = busyHtml();
  let files = [];
  let failure = "";
  try {
    const { brains } = await apiFetch("/api/brains");
    for (const brain of brains.filter((entry) => entry.enabled)) {
      const { changes } = await apiFetch(`/api/brains/tools?${new URLSearchParams({ id: brain.id, tools: "true" })}`);
      files.push(...changes.map((change) => change.path));
    }
  } catch (error) {
    failure = error.message;
  }
  if (!body.isConnected) return;
  files = [...new Set(files)];
  body.innerHTML = `<form class="guide-form">
      <p class="muted">${t("guide.teamToolsKey")}</p>
      ${failure ? `<p class="guide-error" role="alert">${esc(failure)}</p>` : ""}
      ${files.length ? advanced(`<ul class="brain-files">${files.map((path) => `<li class="mono">${esc(path)}</li>`).join("")}</ul>`) : failure ? "" : `<p class="muted">${t("guide.noTools")}</p>`}
      ${actionsHtml(env.step, t("guide.letTools"))}
    </form>`;
  body.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    void attempt(body, env, () => runStep(env.mode.id, env.step.id));
  });
}

/** The search choice card with what this PC recommends; the answer is the card's selection, applied when the step runs. */
async function embeddingStep(body, env) {
  body.innerHTML = busyHtml();
  let view;
  try {
    view = await loadEmbeddingChoice();
  } catch (error) {
    if (!body.isConnected) return;
    body.innerHTML = `<p class="guide-error" role="alert">${esc(error.message)}</p><div class="guide-actions"><button class="btn" type="button" data-skip>${t("guide.skipStep")}</button></div>`;
    return;
  }
  if (!body.isConnected) return;
  const selection = startingSelection(view);
  body.innerHTML = `<form class="guide-form" novalidate>${embeddingChoiceHtml(view, selection)}${actionsHtml(env.step, t("guide.next"))}</form>`;
  const form = body.querySelector("form");
  form.addEventListener("change", (event) => applyEmbeddingEvent(event, body, selection));
  form.addEventListener("input", (event) => {
    if (event.target.matches("[data-embedding-url]")) applyEmbeddingEvent(event, body, selection);
    body.querySelector("[data-note]").replaceChildren();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const checked = checkedSelection(selection);
    void attempt(body, env, async () => (checked.error ? { status: "failed", detail: checked.error } : runStep(env.mode.id, env.step.id, checked.value)));
  });
}

const SPECIAL = { "ai-tools": toolsStep, "team-ai-tools": teamToolsStep, embedding: embeddingStep };

/** Draws `env.step` into `body`. env: { mode, step, done(outcome), skip(), joined(store), showProgress() }. */
export function mountStep(body, env) {
  body.onclick = (event) => {
    if (event.target.closest("[data-skip]")) env.skip();
  };
  void (SPECIAL[env.step.id] ?? formStep)(body, env);
}
