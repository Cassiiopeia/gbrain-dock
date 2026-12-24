// /database/new-brain: a server the person already has, for the brain the first setup is about to make. An empty
// database takes a new brain; one that holds a brain already is offered as it is and never written over.

import type { Ctx } from "../core/context.ts";
import { ok } from "../core/contract.ts";
import { storeDatabasePassword } from "../core/database-secret.ts";
import { parseAddress, passwordlessUrl } from "../database/address.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { brainPages, brainSchemaVersion, checkDatabase, schemaChangeOnAttach } from "../database/checks.ts";
import type { NewBrainAnswer } from "../ui/types-database.ts";
import { body, type RouteHandler } from "./api-system.ts";
import { applyConfigPatch } from "../commands/config.ts";

export function newBrainRoutes(deps: { requestCtx: (apply: boolean) => Ctx }): Record<string, RouteHandler> {
  return {
    "POST /database/new-brain": async (req) => {
      const request = await body<{ address: unknown; password?: string; useExisting?: boolean }>(req);
      const ctx = deps.requestCtx(true);
      const address = parseAddress(request.address);
      const password = String(request.password ?? "");
      const checks = await checkDatabase(address, password);
      const failed = checks.filter((check) => !check.isOk);
      // Only "not empty" may be let through, and only when what is there is a brain
      const pages = failed.length === 1 && failed[0]!.id === "empty" ? await brainPages(passwordlessUrl(address), password) : null;
      const isReady = !failed.length || (pages !== null && request.useExisting === true);
      if (isReady) {
        await storeDatabasePassword(ctx, password);
        applyConfigPatch(ctx, { database: { newBrain: "existing", url: passwordlessUrl(address) } });
      }
      const schemaChange = pages === null ? null : schemaChangeOnAttach(await brainSchemaVersion(passwordlessUrl(address), password), makeGbrainRunner(ctx).locate()?.cli ?? null);
      const answer: NewBrainAnswer = { isReady, existingPages: pages, schemaChange, checks: isReady ? [] : failed };
      return ok("database", "status", answer);
    },
  };
}
