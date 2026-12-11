# Summary benchmark

Compares the format and the model of the work summaries (worklog pages) on the same sample of sessions. Run it after changing the summary model or the summary prompt.

The model, endpoint and key come from the app config: `ai.model` and `summarize.fallbackModel` are the models compared by default, the base URL is the configured OpenAI-compatible endpoint (override with `SUMMARY_BENCH_BASE_URL`), and the key is the stored API key. `--model a,b` picks other model names.

```sh
bun tools/summary-bench/run.ts sample --label first      # draw the sessions from the local brain
bun tools/summary-bench/run.ts fingerprint               # backend model name and latency per model
bun tools/summary-bench/run.ts summarize --prompt v2     # summaries per model and prompt
bun tools/summary-bench/run.ts report                    # tables and the comparison with the previous run
```

Stages: `sample`, `fingerprint`, `summarize`, `throughput`, `questions`, `retrieval`, `faithfulness`, `report`.

Common options: `--run name` or `--label name` (results folder `date-label`), `--model a,b`, `--prompt v2,v3b`, `--max-parallel n` (at most 6).

Prompts live in `prompts/<name>.md` with the required headings in `prompts/<name>.headings.json`. The prompts and the question stage are written for Korean summaries; copy them and translate to benchmark another language.

The tool only reads the local brain and the app state. It writes nothing there, and the API key stays in memory.
