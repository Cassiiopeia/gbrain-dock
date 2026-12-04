// Print the GitHub Release notes for one version: its CHANGELOG.md section (written by projectops) plus the
// download and first-start notes in English, Korean and Simplified Chinese.
//   bun scripts/release-notes.ts <x.y.z>
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DISPLAY_NAME, GITHUB_REPO } from "../src/core/product.ts";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("usage: bun scripts/release-notes.ts <x.y.z>");
  process.exit(2);
}

/** The lines under "## [version]" up to the next "## " heading, without the heading itself. */
export function changelogSection(changelog: string, wanted: string): string {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${wanted}]`));
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").replace(/\n*---\s*$/, "").trim();
}

const file = join(import.meta.dir, "..", "CHANGELOG.md");
const changes = existsSync(file) ? changelogSection(readFileSync(file, "utf8"), version) : "";
const dmg = (arch: string) => `${DISPLAY_NAME}-${version}-macos-${arch}.dmg`;

console.log(`${changes || "See the commit history for this release."}

## Downloads

| Platform | File |
|---|---|
| Windows 10/11 x64 | \`gbrain-dock.exe\` |
| macOS 12+ Apple Silicon | \`${dmg("arm64")}\` |
| macOS 12+ Intel | \`${dmg("x64")}\` |

Each file has a \`.sha256\` next to it. \`latest.json\` is the update feed \`gbrain-dock update\` reads.

The binaries are not code-signed or notarized. Windows: SmartScreen → **More info → Run anyway**. macOS: right-click the app → **Open** once, or \`xattr -dr com.apple.quarantine /Applications/${DISPLAY_NAME}.app\`.
Windows: SmartScreen → **추가 정보 → 실행**. macOS: 앱 우클릭 → **열기**를 한 번, 또는 위 \`xattr\` 명령.
Windows：SmartScreen → **更多信息 → 仍要运行**。macOS：右键点击应用 → **打开**一次，或执行上面的 \`xattr\` 命令。

Setup guide: https://github.com/${GITHUB_REPO}#quick-start`);
