# Releases

How a GBrain-Dock release is cut, what it contains, and how the updater uses it.

## Cutting a release

1. Work lands on `develop`. When the release changes something people notice, add one entry for the coming version to `assets/ui/whats-new.json` (plain sentences for readers, in every language; no internal terms or commit wording). An entry is optional: without one the release is still published, `release.yml` leaves a warning and the app shows no "what is new" card. A release PR `develop` → `main` is merged.
   - **Feature card.** A version with a `"new"` entry also carries, next to `version`, either `"cards": ["<id>"]` or `"noCardReason": "<why>"` (`bun test` fails without one). Versions with fixes and improvements only need neither. A new card is: its id and condition in `src/core/highlights.ts`, `features.highlight.<id>.{title,line,later}` in the three UI languages, and its picture and "Try it" place in `assets/ui/views/feature-art.js` (the same check names what is missing). Updated users get it once if they have not used the feature; a new installation does not.
2. The `RELEASE CHANGELOG` workflow (projectops) bumps `version.yml`, writes `CHANGELOG.md` and pushes the tag `vX.Y.Z`.
3. `.github/workflows/release.yml` ("Release builds") starts. It has three triggers, so one of them always fires:
   - `workflow_run` after `RELEASE CHANGELOG` succeeds (the version is read from `version.yml` on `main`)
   - a pushed `v*.*.*` tag
   - `workflow_dispatch` with an existing tag, to rebuild by hand

   A tag whose release already carries `gbrain-dock.exe` is skipped, so two triggers never publish twice (a manual dispatch always rebuilds).
4. Jobs: `resolve` (finds the tag) → `windows` and `macos` (arm64, x64) build in parallel → `publish` collects the artifacts, writes `latest.json` and the notes, and creates or updates the GitHub Release.

## Release assets

| File | Built by | Purpose |
|---|---|---|
| `gbrain-dock.exe` | `scripts/build.ts` on `windows-latest` | Windows x64 program, brand icon set |
| `gbrain-dock.exe.sha256` | `scripts/build.ts` | hash of the exe |
| `GBrain-Dock-X.Y.Z-macos-arm64.dmg`, `...-macos-x64.dmg` | `scripts/package-macos.sh` | macOS app bundle in a dmg (Developer ID signed, notarized and stapled when the signing secrets exist; otherwise ad-hoc signed) |
| `*.dmg.sha256` | `scripts/package-macos.sh` | hash of each dmg |
| `latest.json` | `scripts/release-feed.ts` | the update feed |

The names come from `src/core/product.ts` (`CLI_NAME`, `DISPLAY_NAME`); renaming the product renames the assets.

## The exe icon

`bun build --compile` appends the program to a copy of the bun runtime exe. The brand icon is written into that runtime first (`scripts/set-exe-icon.ts`; the image comes from `src/core/brand-icon.ts`), because a finished exe cannot be edited. This works on any host:

- Windows x64: the running bun is copied and patched.
- Linux and macOS (cross-compiling the Windows exe): `scripts/fetch-bun-runtime.ts` downloads the matching `@oven/bun-windows-x64` package, verifies its npm integrity, and that runtime is patched.
- `GBRAIN_DOCK_COMPILE_EXECUTABLE` points at a runtime you already have (for example from an internal mirror) and skips the download.

The build stops with an error when the runtime's icon slot is not found (a new bun release changed its layout); update `scripts/set-exe-icon.ts` then. For a closed network, `BUN_RUNTIME_REGISTRY` (or `BUN_CONFIG_REGISTRY`) points the runtime download at a npm mirror.

## The feed: `latest.json`

```json
{
  "version": "1.2.3",
  "url": "https://github.com/Cassiiopeia/gbrain-dock/releases/download/v1.2.3/gbrain-dock.exe",
  "sha256": "<64 hex>",
  "channel": "stable",
  "publishedAt": "2026-01-02T03:04:05.000Z",
  "platforms": {
    "win32-x64": { "url": "…/gbrain-dock.exe", "sha256": "<64 hex>" },
    "darwin-arm64": { "url": "…/GBrain-Dock-1.2.3-macos-arm64.dmg", "sha256": "<64 hex>" },
    "darwin-x64": { "url": "…/GBrain-Dock-1.2.3-macos-x64.dmg", "sha256": "<64 hex>" }
  }
}
```

- `url` and `sha256` at the top level are the Windows exe. They are what `gbrain-dock update --apply` downloads, verifies and swaps in (`src/core/update.ts`, `src/core/feed.ts`).
- `platforms` is keyed by `<process.platform>-<process.arch>`; a client picks the entry for its own OS and CPU. The macOS entries are dmg files.
- URLs point at the immutable tag (`releases/download/vX.Y.Z/…`), never at `latest`.
- `scripts/release-feed.ts` reads the `<file>.sha256` files next to the binaries, fails when the Windows exe is missing, and runs the result through `validateFeed` so a feed the updater would reject is never published.

The default update source is `https://github.com/Cassiiopeia/gbrain-dock/releases/latest/download/latest.json` (`src/core/endpoints.ts`). `config.update.source` replaces it with any http(s) URL, for example a mirror that serves the same `latest.json` and files; a private mirror can require a token stored as the secret `update-token`.

## How the updater picks the asset

- Windows: the updater downloads the top-level `url` as `gbrain-dock.new.exe` in the install folder, checks its sha256 against the feed, and swaps it in (`gbrain-dock.exe` → `gbrain-dock.old.exe` for rollback).
- macOS: a Developer ID signed app in a folder the user can write replaces itself from the `platforms["darwin-<arch>"]` dmg (`src/core/mac-update.ts`): sha256, signature, same team and bundle id, Gatekeeper and version are checked, then the two app bundles trade places in one step. Any other app (ad-hoc build, translocated, read-only folder) offers the dmg for download. There is no rollback button on macOS; a new version that does not answer is rolled back by the update itself.

## Testing a release locally

```bash
bun test                                     # tests and architecture rules
bun scripts/build.ts                         # dist/gbrain-dock.exe + .sha256, icon applied
dist/gbrain-dock.exe version                 # smoke test
bun scripts/release-feed.ts 1.2.3 --dry-run  # print latest.json without writing it
```

`--dist <dir>` reads the assets from another folder; `--dry-run` prints without writing `dist/latest.json`; the third argument sets the channel.

To run the updater against a local feed, write the feed, replace the GitHub origin with a local server, and serve `dist`:

```bash
bun scripts/release-feed.ts 1.2.3
sed -i 's#https://github.com/Cassiiopeia/gbrain-dock/releases/download/v1.2.3#http://127.0.0.1:8099#g' dist/latest.json
bun x serve dist -l 8099 &               # or: python -m http.server 8099 --directory dist
gbrain-dock update --source http://127.0.0.1:8099/latest.json            # plan
gbrain-dock update --source http://127.0.0.1:8099/latest.json --apply    # install (needs a newer version than the running one)
```

Use a throwaway home (`--home ./.tmp/release-test`) so nothing in your real install changes.

## macOS signing and notarization

`release.yml` signs the app with a Developer ID Application certificate (hardened runtime, `scripts/macos-entitlements.plist`), notarizes the dmg with `notarytool`, staples the ticket and checks it with `stapler validate` and `spctl`. Without the secrets below (forks) the step is skipped with a notice and the build stays ad-hoc signed.

| Repository secret | Holds |
|---|---|
| `MACOS_DEVELOPER_ID_P12_BASE64` | the Developer ID Application certificate with its private key (.p12), base64 |
| `MACOS_DEVELOPER_ID_P12_PASSWORD` | the password of that .p12 |
| `APPLE_NOTARY_KEY_P8_BASE64` | an App Store Connect API key (.p8), base64 |
| `APPLE_NOTARY_KEY_ID` | the key id of that API key |
| `APPLE_NOTARY_ISSUER_ID` | the issuer id of the Apple developer team |

Try it without a release: run the "Release builds" workflow by hand with `dry_run` on. It builds, signs and notarizes the current commit and keeps the files as artifacts; no tag and no release is created.

## Checks before and after publishing

- **Virus scan before publishing** (`.github/workflows/virus-scan.yml`, called by `release.yml`): Microsoft Defender (`MpCmdRun` custom scan after a signature update) on the exe, ClamAV on the exe and the dmgs. A detection fails the run and stops the release. A scanner that could not run is written as `not_checked` in the run summary, never as clean. Run it by hand on a published release (no release, no tag): "Virus scan" workflow with `tag`. `eicar_self_test` adds the harmless EICAR test string and the run must fail.
- **VirusTotal after publishing**: needs the repository secret `VT_API_KEY` (a free VirusTotal account; the free API allows 4 requests per minute and 500 per day, and not for commercial use). Without it the job prints a notice and is skipped. The report links go into the release notes; a flag by one or two engines does not fail the release (unsigned bun-compiled programs often get false alarms).
- **Build attestation**: the exe, the dmgs and `latest.json` get a GitHub artifact attestation (`actions/attest-build-provenance`). Check: `gh attestation verify <file> --repo Cassiiopeia/gbrain-dock`.
- Third-party actions in this repository's own workflows (`ci`, `e2e*`, `pages`, `release`, `virus-scan`) are pinned to a commit SHA with the version in a comment; Dependabot proposes updates. The `PROJECT-COMMON-*` workflows come from the projectops template and keep its tags; they are changed upstream, not here.

## Regenerating the Port G icons

Edit only the three `b-port-g*.svg` masters in `docs/design/brand-candidates/logo/`.
Run `uv run scripts/generate-brand.py` from the repository root and commit the generated files.
The web UI and the site receive the same SVG and PNG favicons. The Windows build
uses the 256 px image for the executable and seven sizes for the window ICO.
The macOS packager uses a padded tile for the app and volume, and compiles the
menu bar helper with the system Swift compiler. AppKit tints the monochrome template.
