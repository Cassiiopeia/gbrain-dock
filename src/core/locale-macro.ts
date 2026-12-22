import { readFileSync } from "node:fs";
import names from "../language-names.json";

// Embed dictionaries at build time so compiled binaries need no adjacent files.
export function dictionaries(folder: "src" | "assets/ui"): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.keys(names).map(id => [
    id, JSON.parse(readFileSync(new URL("../../" + folder + "/locales/" + id + ".json", import.meta.url), "utf8")),
  ]));
}
