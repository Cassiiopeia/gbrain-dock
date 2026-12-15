// Feedback delivery: the report is composed on this PC, the screenshots and the log zip are saved in a local folder and
// the GitHub "new issue" page opens with the text filled in. The product sends nothing itself; the user drags the saved
// files onto the page. Title, text and the zip are masked (logs/mask.ts) before they are written.

import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import {
  FEEDBACK_BODY_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_SENDER_MAX,
  FEEDBACK_TITLE_MAX,
  senderText,
  type FeedbackInput,
  type FeedbackPreview,
  type FeedbackResult,
  type SentFeedback,
} from "../core/contract-feedback.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import { GITHUB_REPO } from "../core/product.ts";
import type { AppLog } from "../core/app-log.ts";
import type { Masker } from "../logs/mask.ts";
import { copyImageToClipboard } from "./clipboard.ts";
import { fitForUrl, type DraftParts } from "./draft.ts";
import { decodeImages, parseImages, saveImages } from "./images.ts";
import { addSent, readSent, removeSent } from "./sent-store.ts";
import { collectSystemInfo, type SystemSources } from "./system-info.ts";

export interface FeedbackDeps {
  ctx: Pick<Ctx, "stateDir" | "now">;
  /** Masks every text that is written (secrets of this app, the user's folders). */
  makeMask: () => Promise<Masker>;
  system: SystemSources;
  /** Builds the masked log zip (logs/export.ts); it is moved into the report folder. */
  exportZip: () => Promise<{ path: string; filename: string }>;
  /** Opens an address in the default browser; false when nothing could be opened (headless runs). */
  openUrl: (url: string) => Promise<boolean>;
  /** Shows a file selected in the file manager. */
  revealFile: (path: string) => void;
  log?: AppLog;
}

/** Folder (under the state folder) holding one folder per prepared report. */
const FOLDER_NAME = "feedback";

const feedbackRoot = (stateDir: string) => join(stateDir, FOLDER_NAME);

function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

export function parseFeedbackInput(value: unknown): FeedbackInput {
  const raw = (value ?? {}) as Record<string, unknown>;
  // Older forms offered privacy that the public issue page cannot provide.
  if (raw.isPrivate !== undefined && raw.isPrivate !== false) throw new DockError("bad_request", m("feedback-send.public-only"));
  if (!FEEDBACK_KINDS.includes(raw.kind as FeedbackInput["kind"])) throw new DockError("bad_request", m("feedback-send.kind"));
  if (typeof raw.title !== "string" || !raw.title.trim()) throw new DockError("bad_request", m("feedback-send.title-empty"));
  if (raw.title.trim().length > FEEDBACK_TITLE_MAX) throw new DockError("bad_request", m("feedback-send.title-long", { max: FEEDBACK_TITLE_MAX }));
  if (typeof raw.body !== "string") throw new DockError("bad_request", m("feedback-send.body"));
  if (raw.body.length > FEEDBACK_BODY_MAX) throw new DockError("bad_request", m("feedback-send.body-long", { max: FEEDBACK_BODY_MAX }));
  if (typeof raw.attachLogs !== "boolean" || typeof raw.includeSystem !== "boolean") throw new DockError("bad_request", m("feedback-send.choices"));
  if (raw.anonymous !== undefined && typeof raw.anonymous !== "boolean") throw new DockError("bad_request", m("feedback-send.anonymous"));
  const isAnonymous = raw.anonymous === true;
  const sender = isAnonymous ? "" : oneLine(raw.sender);
  if (raw.anonymous === false && !sender) throw new DockError("bad_request", m("feedback-send.name"));
  if (sender.length > FEEDBACK_SENDER_MAX) throw new DockError("bad_request", m("feedback-send.name-long", { max: FEEDBACK_SENDER_MAX }));
  return { kind: raw.kind as FeedbackInput["kind"], title: raw.title, body: raw.body, attachLogs: raw.attachLogs, includeSystem: raw.includeSystem, anonymous: isAnonymous, sender, images: parseImages(raw.images) };
}

function fmtSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function partsOf(deps: FeedbackDeps, input: FeedbackInput, attachments: string[]): Promise<DraftParts> {
  const system = input.includeSystem ? await collectSystemInfo(deps.ctx, deps.system, deps.ctx.now().getTime()) : null;
  return { input, system, attachments };
}

const logsNote = () => m("feedback-send.logs-note");
const imageNote = (name: string, size?: string) => m("feedback-send.image-note", { name, size: size ? ` (${size})` : "" });

export async function previewFeedback(deps: FeedbackDeps, input: FeedbackInput): Promise<FeedbackPreview> {
  const mask = await deps.makeMask();
  const images = decodeImages(input.images ?? []);
  const attachments = [...(input.attachLogs ? [logsNote()] : []), ...images.map((image) => imageNote(image.name, fmtSize(image.bytes.length)))];
  const { draft, isShortened } = fitForUrl(await partsOf(deps, input, attachments), mask);
  return {
    delivery: "browser",
    title: draft.title,
    sender: senderText(input),
    description: draft.description,
    labels: draft.labels,
    attachLogs: input.attachLogs,
    imageNames: images.map((image) => image.name),
    isShortened,
    target: m("feedback-send.target", { repo: GITHUB_REPO }),
  };
}

async function makeZip(deps: FeedbackDeps, folder: string): Promise<{ path: string | null; error: string | null }> {
  try {
    const zip = await deps.exportZip();
    mkdirSync(folder, { recursive: true });
    const target = join(folder, basename(zip.path));
    try {
      renameSync(zip.path, target);
    } catch {
      // A rename across drives fails: copy, then drop the source.
      copyFileSync(zip.path, target);
      rmSync(zip.path, { force: true });
    }
    return { path: target, error: null };
  } catch (error) {
    // The report still opens; the screen tells that the logs are missing.
    deps.log?.warn("feedback", `log zip not made: ${errorMessage(error)}`);
    return { path: null, error: m("feedback-send.zip-failed") };
  }
}

/** Removes report folders no longer in the sent list (the list keeps the newest entries). */
function pruneFolders(stateDir: string): void {
  const root = feedbackRoot(stateDir);
  if (!existsSync(root)) return;
  const kept = new Set(readSent(stateDir).map((item) => item.folder && resolve(item.folder).toLowerCase()));
  for (const name of readdirSync(root)) {
    const folder = resolve(root, name);
    if (!kept.has(folder.toLowerCase())) rmSync(folder, { recursive: true, force: true });
  }
}

export async function sendFeedback(deps: FeedbackDeps, input: FeedbackInput): Promise<FeedbackResult> {
  const mask = await deps.makeMask();
  const now = deps.ctx.now();
  const id = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 17);
  const folder = join(feedbackRoot(deps.ctx.stateDir), id);
  const saved = saveImages(folder, decodeImages(input.images ?? []));
  const zip = input.attachLogs ? await makeZip(deps, folder) : { path: null, error: null };
  const attachments = [...(zip.path ? [logsNote()] : []), ...saved.paths.map((path) => imageNote(basename(path)))];
  const { draft, url, isShortened } = fitForUrl(await partsOf(deps, input, attachments), mask);
  const isBrowserOpened = await deps.openUrl(url);
  const first = zip.path ?? saved.paths[0] ?? null;
  // The file manager after the browser, so the saved files are the window in front.
  if (first) {
    await Bun.sleep(600);
    deps.revealFile(first);
  }
  const hasFiles = first !== null;
  addSent(deps.ctx.stateDir, { id, title: draft.title, sender: senderText(input), sentAt: now.toISOString(), url, folder: hasFiles ? folder : null, imagePaths: saved.paths, zipPath: zip.path });
  pruneFolders(deps.ctx.stateDir);
  deps.log?.info("feedback", `report ${id} opened (${saved.paths.length} images${zip.path ? ", logs" : ""})`);
  return { mode: "browser", url, isBrowserOpened, isShortened, folder: hasFiles ? folder : null, imagePaths: saved.paths, zipPath: zip.path, zipError: zip.error, imagesFailed: saved.failed };
}

export function listSentFeedback(deps: Pick<FeedbackDeps, "ctx">): SentFeedback[] {
  return readSent(deps.ctx.stateDir);
}

/** Takes one entry out of the sent list and deletes its saved files. */
export function forgetFeedback(deps: Pick<FeedbackDeps, "ctx">, id: unknown): { removed: boolean } {
  if (typeof id !== "string") throw new DockError("bad_request", m("feedback-send.not-found"));
  const item = removeSent(deps.ctx.stateDir, id);
  if (!item) throw new DockError("bad_request", m("feedback-send.not-found"));
  if (item.folder && isInsideReports(deps.ctx.stateDir, item.folder)) rmSync(item.folder, { recursive: true, force: true });
  return { removed: true };
}

/** True for a path inside the reports folder: the only files the screen may ask to copy or show. */
export function isInsideReports(stateDir: string, path: string): boolean {
  if (!isAbsolute(path)) return false;
  const rel = relative(feedbackRoot(stateDir), resolve(path));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function reportFile(deps: Pick<FeedbackDeps, "ctx">, path: unknown): string {
  if (typeof path !== "string" || !isInsideReports(deps.ctx.stateDir, path) || !existsSync(path)) throw new DockError("bad_request", m("feedback-send.no-file"));
  return path;
}

export async function copyFeedbackImage(deps: Pick<FeedbackDeps, "ctx">, path: unknown): Promise<{ copied: boolean }> {
  return { copied: await copyImageToClipboard(reportFile(deps, path)) };
}

export function revealFeedbackPath(deps: Pick<FeedbackDeps, "ctx" | "revealFile">, path: unknown): { opened: boolean } {
  deps.revealFile(reportFile(deps, path));
  return { opened: true };
}
