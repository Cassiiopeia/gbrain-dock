// Runtime files of `gbrain-dock serve` under <stateDir>: pid files, UI token, stop request and the redacted server log.

import { randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { appendRotating, rotateLogFile } from "../core/log-rotate.ts";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic, writeTextAtomic } from "../core/fsutil.ts";
import { redactText } from "../core/redact.ts";

export function runDir(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "run");
}
export function serverPidPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(runDir(ctx), "gbrain-server.pid");
}
export function supervisorPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(runDir(ctx), "serve.json");
}
export function uiTokenPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(runDir(ctx), "ui-token");
}
export function stopRequestPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(runDir(ctx), "serve.stop");
}
export function serverLogPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "logs", "gbrain-server.log");
}

/** What the supervisor records about the gbrain server it spawned. */
export interface ServerPidRecord {
  pid: number;
  port: number;
  startedAt: string;
}

export interface SupervisorRecord {
  pid: number;
  uiPort: number;
  port: number;
  startedAt: string;
}

export function readServerPid(ctx: Pick<Ctx, "stateDir">): ServerPidRecord | null {
  const stored = readJsonObject(serverPidPath(ctx));
  if (stored.state !== "ok") return null;
  const pid = Number(stored.value.pid);
  const port = Number(stored.value.port);
  if (!Number.isInteger(pid) || !Number.isInteger(port)) return null;
  return { pid, port, startedAt: String(stored.value.startedAt ?? "") };
}

export function writeServerPid(ctx: Pick<Ctx, "stateDir">, record: ServerPidRecord): void {
  writeJsonAtomic(serverPidPath(ctx), record);
}

export function clearServerPid(ctx: Pick<Ctx, "stateDir">): void {
  rmSync(serverPidPath(ctx), { force: true });
}

export function readSupervisor(ctx: Pick<Ctx, "stateDir">): SupervisorRecord | null {
  const stored = readJsonObject(supervisorPath(ctx));
  if (stored.state !== "ok") return null;
  const pid = Number(stored.value.pid);
  if (!Number.isInteger(pid)) return null;
  return { pid, uiPort: Number(stored.value.uiPort), port: Number(stored.value.port), startedAt: String(stored.value.startedAt ?? "") };
}

/** Fresh random UI token, written user-only; returned to the caller that serves the API. */
export function createUiToken(ctx: Pick<Ctx, "stateDir">): string {
  const token = randomBytes(32).toString("hex");
  writeTextAtomic(uiTokenPath(ctx), token, { private: true });
  return token;
}

export function readUiToken(ctx: Pick<Ctx, "stateDir">): string | null {
  try {
    const token = readFileSync(uiTokenPath(ctx), "utf8").trim();
    return token || null;
  } catch {
    // No token file: no supervisor is running for this state dir.
    return null;
  }
}

/** Append-only, redacted log that rotates at 5 MB (5 files kept). Known secret values are masked in addition to the generic patterns. */
export class RedactedLog {
  private known: string[] = [];
  constructor(public readonly path: string) {}

  setKnownSecrets(values: (string | null | undefined)[]): void {
    this.known = values.filter((v): v is string => !!v && v.length >= 6);
  }

  rotateIfLarge(): void {
    rotateLogFile(this.path);
  }

  /** `level` is written into the line for text whose words cannot give it (a translated sentence). */
  write(source: string, text: string, level?: "ERROR"): void {
    const timestamp = new Date().toISOString();
    const lines = text.replace(/\r/g, "").split("\n").filter((line) => line.length > 0);
    if (!lines.length) return;
    const out = lines.map((line) => `${timestamp} ${level ? `${level} ` : ""}[${source}] ${redactText(line, this.known)}`).join("\n") + "\n";
    // Rotates at 5 MB (5 files kept); a failure only loses the line, logging must never take the supervisor down.
    appendRotating(this.path, out);
  }
}

export function tailFile(path: string, lines: number): string[] {
  try {
    const all = readFileSync(path, "utf8").replace(/\r/g, "").split("\n");
    if (all[all.length - 1] === "") all.pop();
    return all.slice(-Math.max(0, lines));
  } catch {
    // A missing log reads as no lines.
    return [];
  }
}
