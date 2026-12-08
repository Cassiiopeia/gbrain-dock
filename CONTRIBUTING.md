# Contributing to GBrain-Dock

Thanks for helping. Bug reports, translations, docs and code are all welcome. Issues labelled [`good first issue`](https://github.com/Cassiiopeia/gbrain-dock/labels/good%20first%20issue) are a good place to start.

## Set up

You need [Bun](https://bun.sh) 1.4 or newer. Windows is the main platform; macOS and Linux work for development.

```sh
git clone https://github.com/Cassiiopeia/gbrain-dock.git
cd gbrain-dock
bun install
bun test                 # all tests
bun run typecheck        # tsc --noEmit
bun run build            # dist/gbrain-dock(.exe) for this machine
bun src/ui/server.ts --mock --port 3294   # the management page with mock data
```

Run the binary against a throwaway home so it never touches your real setup:

```sh
bun src/cli.ts doctor --home ./.tmp/home
```

## Branches and pull requests

- Branch from `develop` and open the pull request against `develop`. `main` only receives release pull requests.
- Keep one topic per pull request. Add or update tests for behaviour you change.
- CI runs the tests and the type check on Windows, macOS and Linux.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/). The release version is computed from them:

| Prefix | Example | Version bump |
|---|---|---|
| `feat:` | `feat(llm): add a Google-compatible endpoint` | minor |
| `fix:` | `fix(tray): keep the menu labels in UTF-8` | patch |
| `docs:`, `test:`, `refactor:`, `chore:`, `ci:` | `docs: explain the proxy settings` | patch |
| `feat!:` or `BREAKING CHANGE:` in the body | `feat!: rename the config key` | major |

Reference the issue in the body (`Closes #12`).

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
4. Run `bun test`: the locale test fails if a key is missing, extra, or has different placeholders, and an architecture rule fails if Korean text is written outside the locale files.
5. Optionally add `README.<lang>.md` and link it from every README's language line.

Missing keys fall back to English, so a partial translation is still useful.

## Screenshots

The pictures in `docs/images/` come from the mock UI, so no real keys, paths or names appear:

```sh
bun src/ui/server.ts --mock --port 39132
chrome --headless=new --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,1000   --screenshot=dashboard.png "http://127.0.0.1:39132/#dashboard"
```

Any view name works as the hash (`onboarding`, `harnesses`, `folders`, `settings`). Switch the mock to another language in **Settings** first for a localized picture.

## Reporting bugs

Open an issue with the steps, what you expected, what happened, your OS and the GBrain-Dock version (`gbrain-dock version`). Attach the output of `gbrain-dock doctor`; it never contains keys. Report security problems privately as described in [SECURITY.md](SECURITY.md).

By contributing you agree that your work is released under the [MIT License](LICENSE).
