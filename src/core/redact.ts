import secretRules from "../../templates/omp/secret-rules.json";

const SECRET_KEY = /(authorization|token|secret|password|passwd|api[_-]?key|apikey|bearer|cookie|credential)/i;

/** Mask string values under secret-looking keys, and secret-looking substrings anywhere. */
export function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = typeof item === "string" && SECRET_KEY.test(key) ? "<secret>" : redactValue(item);
    return out;
  }
  if (typeof value === "string") return redactText(value);
  return value;
}

/** Secret shapes in free text: templates/omp/secret-rules.json, shared with the omp/pi capture extension. */
const SECRET_RULES = secretRules.map((rule) => ({ find: new RegExp(rule.find, rule.flags), replace: rule.replace }));

/** Mask known secret values, then every shape in the shared rules. */
export function redactText(text: string, known: (string | null | undefined)[] = []): string {
  let out = text;
  for (const secret of known) if (secret && secret.length >= 6) out = out.split(secret).join("<secret>");
  for (const rule of SECRET_RULES) out = out.replace(rule.find, rule.replace);
  return out;
}

/**
 * Partly masked secret for display: first 6 + "****" + last 4.
 * Shorter values show at most half of their characters (6 or fewer: only "****").
 */
export function maskSecret(value: string): string {
  const clean = value.trim();
  const visible = Math.min(10, Math.floor(clean.length / 2));
  if (clean.length <= 6) return "****";
  const tail = Math.min(4, Math.floor(visible / 2));
  const head = Math.min(6, visible - tail);
  return `${clean.slice(0, head)}****${clean.slice(clean.length - tail)}`;
}
