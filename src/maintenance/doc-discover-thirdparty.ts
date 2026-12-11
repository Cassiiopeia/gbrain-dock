// Tells the owner's own work documents from someone else's library, framework or tool documentation that happens to
// sit on the PC (an SDK checkout, an unpacked download, a tool's doc folder). No single sign is enough; the signs add up.

import { baseName } from "./doc-discover-paths.ts";
import { m } from "../core/i18n.ts";

const THRESHOLD = 3;

/** Repository (or top-level folder) names of well-known frameworks, languages and tools; an exact name only ("flutter", not "flutter-app"). */
const KNOWN_PROJECTS = new Set([
  "flutter", "dart", "dart-sdk", "react", "react-native", "vue", "angular", "svelte", "next.js", "nuxt", "django", "flask", "rails",
  "laravel", "spring-framework", "spring-boot", "kubernetes", "node", "nodejs", "deno", "bun", "rust", "cargo", "go", "golang",
  "python", "cpython", "tensorflow", "pytorch", "llvm", "linux", "kotlin", "swift", "android", "chromium", "electron", "vscode",
  "openjdk", "jdk", "gradle", "maven", "tomcat", "ripgrep", "homebrew", "emsdk", "flutter-sdk", "android-sdk", "npm", "yarn", "pnpm",
]);

/** Folders that tools and downloads are unpacked into. */
const TOOL_SEGMENTS = new Set(["sdk", "sdks", "tools", "toolchain", "toolchains", "programs", "software", "portable", "opt"]);

const VERSIONED = /[-_ .]v?\d+\.\d+(\.\d+)?([-_ .]|$)/i;
const ARCHIVE_SUFFIX = /[-_](master|main)$/i;

/** Names (lower case, without extension) a public open-source project carries at its root and a private work repository rarely does. */
const OPEN_SOURCE_ROOT_FILES = ["code_of_conduct", "contributing"];

function stemOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
}

/**
 * Why the folder looks like third-party documentation, or null. path is the proposal's path, repoRoot the git
 * repository it belongs to (null outside one), rootFiles the document names found directly in that repository root.
 */
export function thirdPartyReason(path: string, repoRoot: string | null, rootFiles: readonly string[]): string | null {
  const segments = path.split("/").filter(Boolean).slice(1);
  const signs: string[] = [];
  let points = 0;
  const top = repoRoot ? baseName(repoRoot).toLowerCase() : (segments[0] ?? "").toLowerCase();
  if (KNOWN_PROJECTS.has(top)) {
    points += 3;
    signs.push(m("discover.knownProject", { top }));
  }
  const versioned = segments.find((segment) => VERSIONED.test(segment) || ARCHIVE_SUFFIX.test(segment));
  if (versioned && !repoRoot) {
    points += 3;
    signs.push(m("discover.versionedFolder"));
  } else if (versioned) points += 1;
  if (segments.some((segment) => TOOL_SEGMENTS.has(segment.toLowerCase()))) {
    points += 2;
    signs.push(m("discover.toolFolder"));
  }
  const stems = new Set(rootFiles.map(stemOf));
  if (repoRoot && OPEN_SOURCE_ROOT_FILES.every((stem) => stems.has(stem))) {
    points += 2;
    signs.push(m("discover.ossBasics"));
  }
  return points >= THRESHOLD ? m("discover.thirdParty", { signs: signs.join(", ") }) : null;
}
