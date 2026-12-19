# Architecture audit: gbrain-dock (2026-12-19)

Base: `origin/develop` at 2c546de (v0.22.1). Diagnosis only: no code was changed, nothing was frozen.
Scope: 546 production files (530 TypeScript, 96 JavaScript UI, 32 Python in `.github/scripts`), 112 test files.
Excluded by the CLI: 2 generated files (`scripts/mac-icons.ts`, `src/core/brand-icon.ts`). `.github/scripts/*.py` is installed template tooling (projectops): its hits are listed under "Not fixed here".

## One-line conclusion

The repo already enforces most of what this audit would freeze (17 rule tests, 0 failing, only 2 frozen entries in total), so the remaining debt is small: five 155–240 line functions in the document-discovery and admin code, constants repeated between the plain-JS UI and the TypeScript server, hand copies of the docs in `site/docs/`, and a wide band of files sitting just under the 400-line cap.

## Numbers (scan · assets · deps · rule-docs)

| Item | Value | Previous audit |
|---|---|---|
| Production / test files | 546 / 112 | none (first audit) |
| `unhandled_catch` | 196 (47 in `src/`, rest `.github/`) | none |
| Catches without a reason comment (rule `catch-has-reason`) | 0 | none |
| `swallowed_catch` | 4, all in `.github/scripts/*.py` | none |
| `test_code_in_production` | 23 files, all `src/ui/mock/` (dynamic import only, see below) | none |
| `long_files` over 300 lines | 42 (4 are `.github/scripts/*.py`) | none |
| Files at 380–399 lines (`src/`) | 8 (28 files between 300 and 400) | none |
| `long_functions` over 60 lines | 51 | none |
| `duplicate_constants` | 14 groups | none |
| `issue_ref_comments` | 60, all in `.github/` | none |
| `boolean_names` | 397 (mostly API/config contract fields) | none |
| `layer_violations`, cross-module repository use | 0, 0 | none |
| Asset copies, same name different content | 11 groups, 0 divergent | none |
| Rule documents: missing path references | 5 | none |
| `ledger check` | 17 rules, 0 failing; 2 frozen entries in `no-hardcoded-service-urls.allow`, 0 in the other lists | none |

## Top 10

| # | Severity | Problem | Evidence | Cause |
|---|---|---|---|---|
| 1 | high | Public pages and docs tell macOS users the app is "ad-hoc signed, not notarized" and to strip quarantine, while releases are notarized; SECURITY.md says the binaries are "not code-signed or notarized"; the zh-CN README contradicts itself | `site/index.md:76`, `site/ko/index.md:76`, `site/zh/index.md:76`, `site/docs/release.md:23`, `SECURITY.md:21`, `README.ko.md:56` and `README.zh-CN.md:56` vs their own line 108, `docs/release.md:23` (correct) | PR for #12 fixed the English README and `docs/release.md` only; the other copies were not found |
| 2 | high | `site/docs/*.md` are hand copies of `docs/*.md` and already differ (release.md 28 lines, architecture/closed-networks/providers 2–4 lines each) | `site/docs/release.md` vs `docs/release.md`; `git ls-files site/docs`; `.github/workflows/pages.yml` has no copy step | no single source for the documentation site |
| 3 | med | Four functions over 190 lines in the document-import and admin code | `src/maintenance/doc-discover-scan.ts:73` (`runScan`, 237), `src/maintenance/doc-discover.ts:86` (`createDocDiscover`, 204), `src/admin/management-api.ts:44` (`makeManagementApi`, 196), `assets/ui/views/brains.js:124` (`connectDialog`, 202) | features were added into one function; `doc-discover-scan.ts` is where the Ollama markdown import bug lives |
| 4 | med | Self-update helper is one 144-line function in the path that swaps the running program | `src/serve/update-helper.ts:65` (`runUpdateHelper`) | grew with #249/#238 fixes; steps are not named |
| 5 | med | Constants repeated between the plain-JS UI and the TypeScript server, including persisted ids | `assets/ui/views/brains.js:13` ↔ `src/brains/brains.ts:24` (`LOCAL_BRAIN="local"`), `assets/ui/views/server-shared.js:6` ↔ `src/admin/backend.ts:8` (`PERSONAL_STORE="personal"`), `assets/ui/views/dashboard-window-notice.js:10` ↔ `src/ui/window/host.ts:37` (`APP_WINDOW_FLAG`), `DAY_MS` in `assets/ui/app.js:129`, `src/feedback/system-info.ts:35`, `src/logs/retention.ts:8` | the UI is plain JS and cannot import TS; no generated or served constants |
| 6 | med | Files crowd the 400-line cap: 8 files at 380–399 lines, 28 files between 300 and 400 in `src/`; the next added line in any of them fails `max-file-lines` mid-feature | `src/serve/gbrain-updater.ts` 399, `src/ui/server.ts` 399, `src/serve/server.ts` 398, `src/maintenance/backfill.ts` 395, `src/ui/types.ts` 395, `src/ui/mock/store.ts` 390, `src/serve/supervisor.ts` 383, `src/serve/ollama.ts` 380 | the rule is enforced, so files stop at the cap instead of being split by responsibility |
| 7 | med | The Windows autostart `Run` key string exists in three places already, and the uninstall key twice; the full uninstall in #282 will add more | `src/core/autostart.ts:21`, `scripts/e2e.ts:298`, `scripts/e2e-removal.ts:23` (`RUN_KEY`); `scripts/e2e.ts:299`, `scripts/e2e-removal.ts:22` (`APPS_KEY`); cochange cluster `scripts/e2e-removal.ts` + `.github/workflows/e2e-removal.yml` + `src/commands/uninstall.ts` | scripts redefine instead of importing from `src/` |
| 8 | med | `config.json` has `version: 1` but only the docs-folder settings have a migration; the next breaking change has no place to go | `src/core/config.ts:19`, `:211`, `:311` (`migrateDocsConfig`, backup `config.json.pre-docs-folders`) | migrations were added per feature, not as a versioned chain |
| 9 | low | Rule documents carry template text for stacks this repo does not have; `docs/architecture/CONVENTIONS.md` is missing | `docs/architecture/rules/README.md:3,4,10,12` (`architecture_rules_test.dart`, `ArchitectureRulesTest.java`, `test_architecture_rules.py`, `app/lib/features/`); `conventions check` = missing | rule folder was installed from the generic template |
| 10 | low | Many near-duplicate `POLL_MS` / `LOG_LINES` / `HOUR_MS` constants across UI views and server files | `assets/ui/update-banner.js:9`, `assets/ui/views/backfill.js:12`, `assets/ui/views/llm-pull.js:6`, `src/maintenance/session-cleanup.ts:19`, `src/serve/auto-update.ts:22`, `src/harness/pi-mcp.ts:35` ↔ `src/serve/probes.ts:11` | each file declares its own; below rule-of-three per value, so only the time-unit constants qualify |

## By stack

### TypeScript (`src/`, `scripts/`, `tools/`)
- [med] long functions as in Top 10 #3, #4. Also `src/ui/api.ts:9` `createUiApi` 124 lines, `src/maintenance/worklog-run.ts:16` `runWorklog` 125 lines, `scripts/e2e-removal.ts:125` 239 lines (test script, low).
- [med] near-cap band, Top 10 #6.
- [low] 16 history-style comments in `src/` (e.g. `src/core/gbrain-update.ts:31`, `src/core/docs-folders.ts:117`, `src/core/download.ts:67`): they describe the current behavior with "no longer"; not worth a pass on their own.
- [low] 2 commented-out-code candidates: `src/core/ollama-install.ts:82`, `src/logs/merge.ts:1` (opened: both are examples inside doc comments, not dead code; no action).
- [low] `fetch(` outside the wrappers only in `scripts/` and `tools/summary-bench/` (dev tools, not shipped). In `src/`, only `src/core/download.ts:75,152`, `src/core/update.ts:83` and `src/maintenance/doc-discover-ai-transport.ts:75` call it, each with timeouts or an injected transport.

### JavaScript UI (`assets/ui/`)
- [med] `connectDialog` 202 lines (`assets/ui/views/brains.js:124`), `mountBackfill` 155 (`backfill.js:111`), `mountDocsStep` 138 (`first-run-docs.js:33`), `bindForm` 132 (`feedback-form.js:92`), `mountInstallPanel` 120 (`install-panel.js:107`), `openUninstallModal` 111 (`settings-uninstall.js:42`).
- [med] constants repeated from the server, Top 10 #5.
- [low] `assets/ui/views/llm.js` has 5 catches, 6 abbreviations, 5 meaningless names (hotspot, 16 hits).

### Cross-stack
- Server enum ↔ UI string drift: Top 10 #5. Locale files: `assets/ui/locales/*.json` and `src/locales/*.json` change together on purpose (cochange cluster of 70 files); `test/locales.test.ts` enforces key and placeholder parity.
- `src/ui/types.ts` (hand-written) ↔ `assets/ui/locales/*.json` ↔ `src/ui/engine-adapter.ts` change together in 12–16 commits (ratio 0.92–0.94): any new engine field touches all three. Not a defect, but there is no check that a field in `types.ts` is actually served.
- `config.sample.json` ↔ `src/core/config.ts` (9 of 10 commits): guarded by `test/config-sample.test.ts`.

### Not fixed here (belongs upstream, projectops template)
`.github/scripts/version_manager.py` (1177 lines), `changelog_manager.py` (665), `ios_release.py` (478), `issue_helper.py` (431), 4 swallowed catches, all 60 issue-number comments, most long comment blocks. Fix in the projectops repo; do not edit the installed copies.

## Not a defect: names that must not be renamed

`boolean_names` (397) sits in `src/ui/types.ts` (28), `src/core/contract.ts` (26), `src/core/config.ts` (18), `src/core/contract-admin.ts` (13), `src/ui/types-settings.ts` (13): these are JSON fields of the engine API and keys of `config.json` (`verifyTls`, `enabled`, `manage`, `serveStop`, `ok`). Renaming `verifyTls` or `enabled` would silently reset an existing user's saved setting. Put these in a migration plan; only new fields should follow `is/has/can/should`.

## Compared with the previous audit

No previous audit exists (`prior_audits` empty). The repo's own enforcement is the baseline: `test/architecture/architecture.rules.test.mjs` and 17 `.rule` files.

## Rule documents

- `AGENTS.md` (5 lines) points to `CONTRIBUTING.md`; no contradiction with the code.
- `docs/architecture/rules/README.md` lists test file names for Flutter, Spring and Python that do not exist here (Top 10 #9).
- `CONTRIBUTING.md` documents Conventional Commits, while real commits use `<title> : <type> : <detail> <issue url>`. `.github/scripts/changelog_manager.py:598-603` parses both, so versions are not affected, but a contributor reading the guide cannot see the maintainers' format.
- No phrase that invites prose comments (`prose_comment_inducing` = 0).

## What is done well

- 17 rule tests with frozen lists that only shrink; `catch-has-reason` leaves 0 undocumented catches across 196; `no-issue-number-comments` keeps issue numbers out of `src/` (all 60 hits are in `.github/`).
- Loopback-only servers with a per-session token, constant-time compare in one place (`src/core/token.ts`), Host and Origin checks on the UI (`src/ui/server.ts:96-103`, `:137`, `:170-175`), token on the engine API (`src/serve/api.ts:327`).
- Config writers refuse an invalid `config.json` instead of overwriting it (`src/core/download.ts:237-239`, `src/commands/setup.ts:83-85`, `src/commands/config.ts:158-163`, `src/brains/brains.ts:60`); migration keeps a backup (`src/core/config.ts:316-322`).
- Program swap keeps one working exe at every step (`src/core/update.ts:200-222`).
- Brand assets are generated from masters (`scripts/generate-brand.py:16`); no asset has same name with different content.
- Mock UI is loaded by `import()` of a computed URL only in `--mock` mode (`src/ui/server.ts:372-373`), guarded by `mock-adapter-dev-only.rule`.
- `deps`: 0 layer violations, 0 cross-module repository uses.

## Could not verify

- Whether the 23 `src/ui/mock/` files (2215 lines) are left out of the compiled exe: read `scripts/build.ts` for `mock` found no mention; confirm with `bun build` output size.
- Function lengths are approximated from braces and indentation.
- Comment ↔ code mismatch: 10 samples read (catch comments in `setup.ts`, `runner.ts`, `serve.ts`, `flow.ts`, `backfill.ts`, `gbrain-restore.ts`, `gbrain-backup.ts`, `update.ts`), all matched.
- Whether the python `.github/scripts` are tests-covered upstream.
- Near-duplicate components in `assets/ui/views/` (first-setup-*, guide-*): not compared line by line.

## Candidate rules to freeze

| id | What it forbids | Current violations |
|---|---|---|
| `no-new-long-functions-over-150` | functions over 150 lines in `src/` and `assets/ui/` (cannot be a regex rule: needs a small AST or brace counter in the existing `.mjs` test) | 5 in production code (`runScan`, `createDocDiscover`, `connectDialog`, `makeManagementApi`, `mountBackfill`) and 1 in `scripts/` |
| `site-docs-single-source` | `site/docs/*.md` tracked in git (generate from `docs/` in `pages.yml` instead) | 5 files |
| `no-stale-signing-claims` | the phrases "not notarized" and "ad-hoc signed" in `*.md` outside CHANGELOG | 7 lines today (Top 10 #1) |
| `ui-constants-from-server` | repeated `PERSONAL_STORE` / `LOCAL_BRAIN` / `APP_WINDOW_FLAG` literals in `assets/ui/` | 3 |

Nothing was frozen: the rules above need the lead's pick first.
