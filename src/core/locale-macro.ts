import { existsSync, readFileSync } from "node:fs";
import names from "../language-names.json";

// Embed dictionaries at build time so compiled binaries need no adjacent files.
export function dictionaries(folder: "src" | "assets/ui"): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.keys(names).map(id => [
    id, JSON.parse(readFileSync(new URL("../../" + folder + "/locales/" + id + ".json", import.meta.url), "utf8")),
  ]));
}

// omp·pi rules block per language: every templates/omp/agents-rules.<lang>.md.tmpl there is.
export function agentRulesTemplates(): Record<string, string> {
  return Object.fromEntries(Object.keys(names).flatMap(id => {
    const file = new URL("../../templates/omp/agents-rules." + id + ".md.tmpl", import.meta.url);
    return existsSync(file) ? [[id, readFileSync(file, "utf8")]] : [];
  }));
}
