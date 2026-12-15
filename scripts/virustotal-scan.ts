// Uploads release files to VirusTotal and writes a markdown section with the report links and the engines that flag a file.
//   bun scripts/virustotal-scan.ts <report.md> <file>...
// VT_API_KEY missing: nothing is uploaded (forks, no account). A flagged file never fails the run: unsigned bun-compiled programs
// often get false alarms by one or two engines, so a person reads the list. Free key limits: 4 requests/minute, 500/day,
// no commercial use (https://docs.virustotal.com/reference/public-vs-premium-api).
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { basename } from "node:path";

const API_BASE_URL = "https://www.virustotal.com/api/v3";
const MILLISECONDS_BETWEEN_REQUESTS = 16_000; // 4 requests per minute
const ANALYSIS_POLL_MILLISECONDS = 20_000;
const ANALYSIS_TIMEOUT_MILLISECONDS = 20 * 60_000;
const REPORT_MARKER = "<!-- virustotal -->";

type EngineResult = { category: string; result: string | null };
type AnalysisAttributes = { status: string; stats: Record<string, number>; results: Record<string, EngineResult> };

const [reportPath, ...filePaths] = process.argv.slice(2);
if (!reportPath || filePaths.length === 0) throw new Error("usage: virustotal-scan.ts <report.md> <file>...");
const apiKey = process.env.VT_API_KEY ?? "";
if (!apiKey) {
  console.log("::notice::VT_API_KEY is not set: VirusTotal scan skipped");
  process.exit(0);
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let lastRequestAt = 0;
async function callApi(url: string, init: RequestInit = {}): Promise<any> {
  const waitMilliseconds = lastRequestAt + MILLISECONDS_BETWEEN_REQUESTS - Date.now();
  if (waitMilliseconds > 0) await sleep(waitMilliseconds);
  lastRequestAt = Date.now();
  const response = await fetch(url, { ...init, headers: { "x-apikey": apiKey, ...(init.headers ?? {}) } });
  if (!response.ok) throw new Error(`VirusTotal ${response.status} for ${new URL(url).pathname}`);
  return response.json();
}

// 파일 1건: 업로드 URL 요청 > 업로드 > 분석 완료 대기 > 결과 요약
async function scanFile(filePath: string): Promise<string> {
  const fileName = basename(filePath);
  const bytes = readFileSync(filePath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const reportUrl = `https://www.virustotal.com/gui/file/${sha256}`;
  try {
    // 32MB 넘는 파일은 전용 업로드 주소가 필요 (exe 약 120MB)
    const uploadUrl: string = (await callApi(`${API_BASE_URL}/files/upload_url`)).data;
    const form = new FormData();
    form.append("file", new Blob([bytes]), fileName);
    const analysisId: string = (await callApi(uploadUrl, { method: "POST", body: form })).data.id;
    const startedAt = Date.now();
    let attributes: AnalysisAttributes | undefined;
    while (Date.now() - startedAt < ANALYSIS_TIMEOUT_MILLISECONDS) {
      await sleep(ANALYSIS_POLL_MILLISECONDS);
      const candidate: AnalysisAttributes = (await callApi(`${API_BASE_URL}/analyses/${analysisId}`)).data.attributes;
      if (candidate.status === "completed") { attributes = candidate; break; }
    }
    if (!attributes) return `- \`${fileName}\`: not checked (analysis did not finish in time) [report](${reportUrl})`;
    const flaggedEngines = Object.entries(attributes.results)
      .filter(([, engine]) => engine.category === "malicious" || engine.category === "suspicious")
      .map(([engineName, engine]) => `${engineName} (${engine.result ?? engine.category})`);
    const { malicious = 0, suspicious = 0, undetected = 0, harmless = 0 } = attributes.stats;
    const verdict = flaggedEngines.length === 0 ? "no engine flags it" : `flagged by ${flaggedEngines.join(", ")}`;
    return `- \`${fileName}\`: ${malicious} malicious, ${suspicious} suspicious, ${undetected + harmless} clean or undetected; ${verdict}. [full report](${reportUrl})`;
  } catch (error) {
    return `- \`${fileName}\`: not checked (${(error as Error).message}) [report](${reportUrl})`;
  }
}

const lines: string[] = [];
for (const filePath of filePaths) lines.push(await scanFile(filePath));
const section = [
  REPORT_MARKER,
  "### VirusTotal",
  "",
  "Uploaded after publishing. One or two unknown engines on an unsigned program are common false alarms; read the report before judging.",
  "",
  ...lines,
  "",
].join("\n");
writeFileSync(reportPath, section);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, section + "\n");
console.log(section);
