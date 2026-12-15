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

Tests are in `test/`, grouped by area (`harness-*.test.ts`, `engine-*.test.ts`, and so on).

## Branches and pull requests

- Branch from `develop` and open the pull request against `develop`. `main` only receives release pull requests.
- Keep one topic per pull request. Add or update tests for behaviour you change.
- Run `bun run typecheck` and the tests for the files you touched before you push; the pull request template has the full checklist.
- CI runs the tests and the type check on Windows, macOS and Linux. A change that only works on one OS needs a guard and a test for the other.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/). The release version is computed from them:

| Prefix | Example | Version bump |
|---|---|---|
| `feat:` | `feat(llm): add a Google-compatible endpoint` | minor |
| `fix:` | `fix(tray): keep the menu labels in UTF-8` | patch |
| `docs:`, `test:`, `refactor:`, `chore:`, `ci:` | `docs: explain the proxy settings` | patch |
| `feat!:` or `BREAKING CHANGE:` in the body | `feat!: rename the config key` | major |

Reference the issue in the body (`Closes #12`).

## When CI fails

| Failed step | What to do |
|---|---|
| Install | `bun.lock` is out of date: run `bun install` and commit the lockfile. |
| Type check | Run `bun run typecheck`; each line names the file and the error. |
| Tests | Run `bun test <file>` for the file in the log. An architecture-rule failure prints the rule and the line to fix. A failure on one OS only usually means a path, permission or process difference: add a guard and a test. |
| Build or package | Run `bun run build` (set `GBRAIN_DOCK_TARGET` for another target); for the macOS app, `bash scripts/package-macos.sh 0.0.0-dev arm64` on a Mac. |

CI uses Bun 1.4.4. Use the same version if a failure does not reproduce.

## How releases work

Maintainers merge a release pull request from `develop` into `main`. The version is computed from the commit titles in that range, the changelog is written, a `vX.Y.Z` tag is pushed, and GitHub Actions builds the Windows exe and both macOS dmgs and attaches them to the release. Contributors do not change `version.yml` or `CHANGELOG.md`. Details, including the repository secrets the maintainer sets for macOS signing and notarization: [docs/release.md](docs/release.md).

## Architecture rules

`docs/architecture/rules/*.rule` are regular-expression rules checked by `bun test`. Do not add lines to an `.allow` file; fix the code instead. Product names come from `src/core/product.ts` and service URLs from `src/core/endpoints.ts`.

## Adding a language

The interface speaks English, Korean and Simplified Chinese. Strings live in one locale file per language; code never contains user-visible text directly.

| Where | Files |
|---|---|
| Management page and onboarding | `assets/ui/locales/<lang>.json` |
| Tray menu, CLI messages, notifications | `src/locales/<lang>.json` |
| Text written into AI-tool profiles | `templates/omp/*.<lang>.md.tmpl` |
| README | `README.<lang>.md`, linked from the language line at the top of every README |

To add a language (use a BCP 47 tag such as `ja` or `pt-BR`):

1. Copy `en.json` to `<lang>.json` in both locale folders and translate the values. Keep the keys and the `{placeholders}` unchanged.
2. Register it: add it to `LANGUAGES` in `src/core/i18n.ts` with its own name (for example `日本語`), import the server file into `MESSAGES` there, and import the page file into `UI_LOCALES` in `src/ui/assets.ts`.
3. Add a work-summary prompt for it in `src/maintenance/summarizer.ts` (`bun run typecheck` points at the place).
4. Run `bun test`: the locale test fails if a key is missing, extra, or has different placeholders, and the architecture rules fail if Korean or Chinese text is written outside the locale files.
5. Optionally add `README.<lang>.md` and link it from every README's language line.

Missing keys fall back to English, so a partial translation is still useful.

## Screenshots

The pictures in `docs/images/` come from the mock UI, so no real keys, paths or names appear:

```sh
bun src/ui/server.ts --mock --port 39132
chrome --headless=new --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,1000   --screenshot=dashboard.png "http://127.0.0.1:39132/#dashboard"
```

Any view name works as the hash (`onboarding`, `harnesses`, `folders`, `settings`). Switch the mock to another language in **Settings** first for a localized picture.

## Reporting bugs and asking questions

Use the issue forms: **Bug report**, **Feature request** or **Question**. A bug report needs the steps, what you expected, what happened, your OS and the GBrain-Dock version (`gbrain-dock version`). Attach the output of `gbrain-dock doctor`; it never contains keys, but remove company host names and private paths. Report security problems privately as described in [SECURITY.md](SECURITY.md).

By contributing you agree that your work is released under the [MIT License](LICENSE).

## Clean-install test

`bun run build`, then `bun scripts/e2e.ts --exe dist/gbrain-dock.exe` installs gbrain into temporary folders from nothing, uses it, deletes everything and runs edge cases (broken settings, taken port, deleted brain, model down). A stand-in model server is part of the script.

`--real` also installs, uninstalls and reinstalls for real. It changes the user profile and registry, so it needs `GBRAIN_DOCK_E2E_REAL=1`, refuses when an install or data already exists, and is meant for the *Clean install* workflow on an empty runner.
