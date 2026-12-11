// Summary benchmark entry: bun tools/summary-bench/run.ts <stage> [--run name | --label name] [--model a,b] [--prompt x,y] [--max-parallel 3]
// Stages: sample summarize throughput questions retrieval faithfulness report fingerprint. See README.md.

import { listFlag, parseArgs } from "./lib/args.ts";
import { makeEnv } from "./lib/env.ts";
import { runFaithfulness } from "./stages/faithfulness.ts";
import { runFingerprint } from "./stages/fingerprint.ts";
import { runQuestions } from "./stages/questions.ts";
import { runReport } from "./stages/report.ts";
import { runRetrieval } from "./stages/retrieval.ts";
import { runSample } from "./stages/sample.ts";
import { runSummarize } from "./stages/summarize.ts";
import { runThroughput } from "./stages/throughput.ts";

const STAGES = { sample: runSample, summarize: runSummarize, throughput: runThroughput, questions: runQuestions, retrieval: runRetrieval, faithfulness: runFaithfulness, report: runReport, fingerprint: runFingerprint };

const args = parseArgs(process.argv.slice(2));
const stage = STAGES[args.stage as keyof typeof STAGES];
if (!stage) {
  console.error(`usage: bun tools/summary-bench/run.ts <${Object.keys(STAGES).join("|")}> [--run NAME] [--label NAME] [--model a,b] [--prompt x,y] [--max-parallel 3]`);
  process.exit(2);
}
await stage(makeEnv(args, (name) => listFlag(args, name)));
