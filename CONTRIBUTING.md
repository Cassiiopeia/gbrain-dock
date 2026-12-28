# Contributing to GBrain-Dock

Thanks for helping. Bug reports, translations, docs and code are all welcome. Issues labelled [`good first issue`](https://github.com/Cassiiopeia/gbrain-dock/labels/good%20first%20issue) are a good place to start.

To take a `good first issue` or `help wanted` issue, comment `/assign` on its own line and a bot assigns it to you (`/unassign` gives it back), so two people do not fix the same thing. If no pull request is linked within 7 days, the issue is free again.

## Set up

You need [Bun](https://bun.sh) 1.4 or newer. Windows is the main platform; macOS and Linux work for development.

```sh
git clone https://github.com/Cassiiopeia/gbrain-dock.git
cd gbrain-dock
bun install
bun test                 # all tests
bun run typecheck        # tsc --noEmit
bun run build            # dist/gbrain-dock.exe (Windows x64 by default, from any OS)
GBRAIN_DOCK_TARGET=bun-darwin-arm64 bun run build   # macOS binary, dist/gbrain-dock
bun src/ui/server.ts --mock --port 3294   # the management page with mock data
```

Run the binary against a throwaway home so it never touches your real setup:

```sh
bun src/cli.ts doctor --home ./.tmp/home
```

A change to loading, the dashboard or the logs screen: run the restart scenario on the built program (macOS or Linux, needs Playwright Chromium). It fails when a placeholder stays grey past the limit and saves captures of every state.

```sh
bun run build   # with GBRAIN_DOCK_TARGET for this computer
python3 scripts/e2e-loading.py --exe dist/gbrain-dock --shots .tmp/loading
```

A change to the Server screen (admin mode): the same way, `python3 scripts/e2e-admin.py --exe dist/gbrain-dock --shots .tmp/admin`. It uses every section against a stand-in management server (`scripts/fake-management-server.ts`), so no real server is changed.

## Where the code lives

[docs/architecture.md](docs/architecture.md) explains the pieces and the principles. The short version:

| To change | Look in |
|---|---|
| A command (`doctor`, `config`, `update`, ...) | `src/commands/` |
| An LLM provider or its model list | `src/core/llm.ts`, `src/core/llm-models.ts` |
| Network settings (proxy, CA, mirrors) | `src/core/network.ts`, `src/core/tls.ts` |
| A first-run step | `src/onboarding/` |
| How an AI tool is connected | `src/harness/` and `templates/` |
| Documents, sessions, summaries | `src/maintenance/` |
| The management page | `src/ui/` (server) and `assets/ui/` (HTML, CSS, JS); see `src/ui/README.md` |
| Build, macOS packaging, release feed | `scripts/`, `.github/workflows/release.yml`, [docs/release.md](docs/release.md) |

`test/` holds fewer than 50 test cases in total, one to three for each place where a silent mistake is costly: deleting or keeping user data, the user's own gbrain, ending the right process, never overwriting a config file the user owns, updates and rollback, secrets in logs, and the local server's token check. The architecture rules (`docs/architecture/rules/`) are the other safety net.

## Branches and pull requests

- Branch from `develop` and open the pull request against `develop`. `main` only receives release pull requests.
- Keep one topic per pull request. Do not add test files or cases for an ordinary change; run it and say what you saw in the pull request. If a mistake can be written as a pattern, add a rule file to `docs/architecture/rules/` instead.
- Run `bun run typecheck` and `bun test` before you push; the pull request template has the full checklist.
- CI runs the tests and the type check on Windows, macOS and Linux. A change that only works on one OS needs a guard for the other.

## Commit messages

Two forms are accepted. The release version is computed from the commit titles in the range, and the release workflow reads both (`.github/scripts/changelog_manager.py`, the tier-1 and tier-2 patterns).

- [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): text`.
- The maintainers' form: `<issue title> : <type> : <detail> <issue url>`, for example `Keep tool-internal folders out of recommended folders : fix : the folder finder skips GBrain data https://github.com/Cassiiopeia/gbrain-dock/issues/253`. The issue title comes first, so a commit tells you which issue it belongs to.

| Type | Conventional example | Version bump |
|---|---|---|
| `feat` | `feat(llm): add a Google-compatible endpoint` | minor |
| `fix` | `fix(tray): keep the menu labels in UTF-8` | patch |
| `docs`, `test`, `refactor`, `chore`, `ci` | `docs: explain the proxy settings` | patch |
| `feat!` or `BREAKING CHANGE:` in the body | `feat!: rename the config key` | major |

A title in neither form is counted as a patch. In either form, reference the issue (`Closes #12` in the body, or the issue URL at the end of the title).

## When CI fails

| Failed step | What to do |
|---|---|
| Install | `bun.lock` is out of date: run `bun install` and commit the lockfile. |
| Type check | Run `bun run typecheck`; each line names the file and the error. |
| Tests | Run `bun test <file>` for the file in the log. An architecture-rule failure prints the rule and the line to fix. A failure on one OS only usually means a path, permission or process difference: add a guard. |
| Build or package | Run `bun run build` (set `GBRAIN_DOCK_TARGET` for another target); for the macOS app, `bash scripts/package-macos.sh 0.0.0-dev arm64` on a Mac. |

CI uses Bun 1.4.4. Use the same version if a failure does not reproduce.

## How releases work

Maintainers merge a release pull request from `develop` into `main`. The version is computed from the commit titles in that range, the changelog is written, a `vX.Y.Z` tag is pushed, and GitHub Actions builds the Windows exe and both macOS dmgs and attaches them to the release. Contributors do not change `version.yml` or `CHANGELOG.md`. Details, including the repository secrets the maintainer sets for macOS signing and notarization: [docs/release.md](docs/release.md).

## Architecture rules

`docs/architecture/rules/*.rule` are regular-expression rules checked by `bun test`. Do not add lines to an `.allow` file; fix the code instead. Product names come from `src/core/product.ts` and service URLs from `src/core/endpoints.ts`.

## Adding an AI tool

An AI tool (Claude Code, Codex, omp, pi, Antigravity, Cursor) is one module in `src/harness/`. The module only describes: it finds the tool on this computer, reports what is already wired, and returns the steps to connect or disconnect. Writing, backups, receipts and removal safety live in `src/harness/executor.ts`, so every tool follows the same rules.

1. Add the tool's id to `HarnessId` in `src/harness/types.ts`.
2. Create `src/harness/<tool>.ts` that exports a `HarnessModule` (`id`, `label`, `detect`, `status`, `plan`; the contract and the `Verification` levels are in `types.ts`). `plan` must never touch an entry that is not gbrain-dock's.
3. Register it in `HARNESSES` in `src/harness/registry.ts` (the array order is the display order).
4. If the tool needs files written into its profile (an extension, an instructions block), put the templates in `templates/` and add the user-visible texts to the locale files.
5. Run `bun run typecheck` and `bun test`; the architecture rules catch a missing translation or a bypass of the executor.

The Antigravity module (`src/harness/antigravity.ts`, first added in commit `191e52a`) is a compact example: one MCP entry and one instructions block, no hooks or extension. It reports `verification: "unverified"` where the file format was taken from the tool's documentation and not exercised against a real install; say the same for a tool you could not try.

## Adding an LLM provider

A provider is one entry of `PROVIDERS` in `src/core/llm.ts`.

1. Add the id to the `LlmProvider` type and an entry to `PROVIDERS` (label, group, gbrain model prefix, key environment variable, default base URL, example model).
2. Add a `case` for it in `complete()` in the same file, which sends one prompt and returns the text. A provider that speaks the OpenAI or Google API can share the existing `case`, as `openai-compatible` and `google-compatible` do.
3. If its public API lists models for a key, add it to the list in `src/core/llm-models.ts` and to `LISTS_MODELS` in `assets/ui/views/llm.js`.
4. Add the short help line under the form: a key in `assets/ui/locales/*.json` (all three languages) and an entry in `PROVIDER_HELP` in `assets/ui/views/llm.js`.
5. Describe it in [docs/providers.md](docs/providers.md) and in the README provider table (all three READMEs).
6. Run `bun run typecheck` and `bun test`; the translation check in the architecture test fails when a language lacks the key.

All current providers came in with the first commit (`2e925c3`); the `google-compatible` entry, its `case` in `complete()` and its `llm.05` help text are the closest template to copy.

## Adding a language

The interface speaks English, Korean, Simplified Chinese and Japanese. Strings live in one locale file per language; code never contains user-visible text directly.

| Where | Files |
|---|---|
| Management page and onboarding | `assets/ui/locales/<lang>.json` |
| Tray menu, CLI messages, notifications | `src/locales/<lang>.json` |
| Summaries, capture-hook words and the memory block in AI-tool profiles | the `<lang>` row of `src/summary-prompts.json` |
| omp and pi rules block (optional, English without it) | `templates/omp/agents-rules.<lang>.md.tmpl` |
| README | `README.<lang>.md`, linked from the language line at the top of every README |

To add a language (use a BCP 47 tag such as `ja` or `pt-BR`):

1. Copy `en.json` to `<lang>.json` in both locale folders and translate the values. Keep the keys and the `{placeholders}` unchanged.
2. Add the tag and native name to `src/language-names.json`. Bun embeds both dictionaries on the next build.
3. Add one row to `src/summary-prompts.json`: headings, prompt, retry instructions, the scripts the language writes with (`SCRIPTS`), the first words of the prompt (`OPENER`) and words that point back to earlier work (`EARLIER_WORK`). English is the fallback. No code changes. `bun test` also asks for the new language in every entry of `assets/ui/whats-new.json`.
4. Take the words for the main terms from [docs/glossary.md](docs/glossary.md) and add a column for the new language.
5. Run `bun test`: the translation check in the architecture test fails if a key is missing, extra, or has different placeholders, and the architecture rules fail if Korean or Chinese text is written outside the locale files.
6. Optionally add `README.<lang>.md` and link it from every README's language line.

Missing keys fall back to English, so a partial translation is still useful.

## Screenshots

The pictures in `docs/images/` come from the mock UI, so no real keys, paths or names appear. One command takes all of them again:

```sh
pip install playwright pillow && playwright install chromium   # once
bun run shots:readme
```

A new picture is one row in `VIEW_SHOTS` in `scripts/readme-screenshots.py`.

## Reporting bugs and asking questions

Use the issue forms: **Bug report**, **Feature request** or **Question**. A bug report needs the steps, what you expected, what happened, your OS and the GBrain-Dock version (`gbrain-dock version`). Attach the output of `gbrain-dock doctor`; it never contains keys, but remove private host names and private paths. Report security problems privately as described in [SECURITY.md](SECURITY.md).

By contributing you agree that your work is released under the [MIT License](LICENSE).

## Clean-install test

`bun run build`, then `bun scripts/e2e.ts --exe dist/gbrain-dock.exe` installs gbrain into temporary folders from nothing, uses it, deletes everything and runs edge cases (broken settings, taken port, deleted brain, model down). A stand-in model server is part of the script.

`--real` also installs, uninstalls and reinstalls for real. It changes the user profile and registry, so it needs `GBRAIN_DOCK_E2E_REAL=1`, refuses when an install or data already exists, and is meant for the *Clean install* workflow on an empty runner.
