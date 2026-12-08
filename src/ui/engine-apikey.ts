// Stored company API key for the engine adapter: masked for views, full only on an explicit reveal.

import { existsSync, statSync } from "node:fs";
import type { Ctx } from "../core/context.ts";
import { maskSecret } from "../core/redact.ts";
import { getSecret, secretPath } from "../core/secrets.ts";
import { m } from "../core/i18n.ts";

/** Stored API key access for the UI: the masked form for views, the full key only for revealApiKey. */
export interface ApiKeyAccess {
  masked(): Promise<string | null>;
  reveal(): Promise<{ apiKey: string }>;
}

export function makeApiKeyAccess(ctx: Ctx): ApiKeyAccess {
  // DPAPI decryption spawns PowerShell, so the masked form is cached until the secret file changes.
  let cache: { stamp: string; masked: string | null } | null = null;
  return {
    async masked() {
      const file = secretPath(ctx, "api-key");
      if (!existsSync(file)) return null;
      const stat = statSync(file);
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      if (cache && cache.stamp === stamp) return cache.masked;
      let masked: string | null = null;
      try {
        const value = await getSecret(ctx, "api-key");
        masked = value ? maskSecret(value) : null;
      } catch {
        // Unreadable (another Windows user or a broken file): views show it as stored without a preview.
        masked = null;
      }
      cache = { stamp, masked };
      return masked;
    },
    async reveal() {
      const value = await getSecret(ctx, "api-key");
      if (!value) throw Object.assign(new Error(m("engine-apikey.01")), { code: "not_found" });
      return { apiKey: value };
    },
  };
}
