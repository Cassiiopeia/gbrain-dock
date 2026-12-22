// Optional reasoning effort for OpenAI-style chat completions: which levels a model takes, and which were refused a moment ago.

/** Levels per model id (a gateway prefix such as "openai/" is ignored). A model that is not listed gets no effort parameter. */
const SUPPORTED_EFFORT: { model: RegExp; levels: readonly string[] }[] = [
  { model: /^gpt-5(?:-mini|-nano)?$/, levels: ["minimal", "low", "medium", "high"] },
  { model: /^(?:o3|o3-mini|o4-mini)$/, levels: ["low", "medium", "high"] },
];

/** A refused pair is tried again after this long, so one outage does not turn the setting off. */
const REFUSED_MS = 30 * 60_000;
const refusedUntil = new Map<string, number>();

const pairKey = (model: string, effort: string) => `${model}\n${effort}`;

/** The effort to send for this model, or null to send none. */
export function effortToSend(model: string, effort: string | undefined, now = Date.now()): string | null {
  if (!effort) return null;
  const name = model.slice(model.lastIndexOf("/") + 1);
  const isListed = SUPPORTED_EFFORT.some((row) => row.model.test(name) && row.levels.includes(effort));
  return isListed && now >= (refusedUntil.get(pairKey(model, effort)) ?? 0) ? effort : null;
}

export function rememberRefusedEffort(model: string, effort: string, now = Date.now()): void {
  refusedUntil.set(pairKey(model, effort), now + REFUSED_MS);
}

/** A rejection that sending no effort may cure. */
export const isEffortRejection = (message: string): boolean => /^HTTP (?:400|5\d\d) /.test(message);
