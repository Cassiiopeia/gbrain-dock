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

/** Mask bearer tokens, URL credentials, key=value secrets and common API key shapes inside free text. */
export function redactText(text: string, known: (string | null | undefined)[] = []): string {
  let out = text;
  for (const secret of known) if (secret && secret.length >= 6) out = out.split(secret).join("<secret>");
  return out
    .replace(/(bearer\s+)[A-Za-z0-9._~+\/=-]{8,}/gi, "$1<secret>")
    // Any scheme (postgres://, redis://, https://); the user part may be empty
    // The password may hold "@": everything up to the last "@" before the path is the login
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s\/@:"']*:[^\s\/"']+@/gi, "$1<secret>@")
    .replace(/([?&](?:token|key|secret|password|api_key)=)[^&\s"']+/gi, "$1<secret>")
    // key=value, key: value, "key": "value", also escaped inside a JSON string; a quoted value is masked whole
    .replace(/((?:api[_-]?key|token|secret|password|passwd)(?:\\?["'])?\s*[:=]\s*)(?:(\\?["'])[^"'\n]{4,}?\2|[^\s"',;]{6,})/gi, (_, key: string, quote = "") => `${key}${quote}<secret>${quote}`)
    .replace(/\b(sk|pk|ghp|gho|glpat|xox[abps])[-_][A-Za-z0-9_-]{12,}/g, "<secret>")
    .replace(/\bgbrain_[A-Za-z0-9_-]{16,}/g, "<secret>");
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
