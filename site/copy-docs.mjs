// The site pages under site/docs come from docs/ (single source); site/docs is not tracked
import { copyFileSync, mkdirSync } from "node:fs";

const pages = ["admin-rollout", "architecture", "claude-cli", "closed-networks", "providers", "release"];
mkdirSync(new URL("./docs/", import.meta.url), { recursive: true });
for (const page of pages) {
  copyFileSync(new URL(`../docs/${page}.md`, import.meta.url), new URL(`./docs/${page}.md`, import.meta.url));
}
