// An error whose English sentence is read by the log and by matchers, and whose screen sentence is in the person's
// language: `message` stays English, `said()` is what a screen prints.

import { errorMessage } from "./errors.ts";
import { m } from "./i18n.ts";

export class SaidError extends Error {
  readonly said: () => string;
  constructor(message: string, key: string, vars?: Record<string, unknown>) {
    super(message);
    this.said = () => m(key, vars);
  }
}

/** The sentence a screen prints for a thrown value: its own wording when it has one. */
export function saidMessage(error: unknown): string {
  const said = (error as { said?: unknown } | null)?.said;
  return typeof said === "function" ? String(said.call(error)) : errorMessage(error);
}
