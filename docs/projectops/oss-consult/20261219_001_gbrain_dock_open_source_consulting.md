# Cassiiopeia/gbrain-dock open-source consulting (2026-12-19)

Mode: audit, read-only (no About, topics, label or file change was made). Base: `develop` at 2c546de, plus `collect` and `local-facts` on 2026-12-19.
Owner goal was not asked (workers do not ask the owner): the plan below assumes **real users first, contributors second**. If the goal is stars, items 6 and 8 move up.
Facts: 2 stars, 2 forks, 43 open issues, created 2026-12-04 (15 days old), 7 assets on the latest release v0.22.1, MIT.

## One-line diagnosis

Type `app` (distributed desktop app, Windows exe and macOS dmg), stage 2 (ready for contributions). Do this first: remove the stale "not notarized / ad-hoc signed" statements from the public site and SECURITY.md, because they tell macOS users to bypass Gatekeeper on an app that is notarized.

## Scores

| Axis | Score | One line |
|---|---|---|
| A First impression | 76 | One-sentence value, audience line, logo and dashboard screenshot on the first screen, install 3 steps; but the first screen shows a dashboard, not the payoff (two tools sharing one memory) and there is no demo of that |
| B Proof of value | 55 | "Why not set it up by hand?" and "Is it for you?" are honest and specific; no numbers (only "5–10 minutes", "about 2.3 GB"), no reproducible claim |
| C Community readiness | 72 | 126-line CONTRIBUTING with CI-failure table and add-a-language steps, 3 yml issue forms, PR template, Discussions, CoC, SUPPORT, AGENTS.md with an AI-PR policy; zero outside issues or PRs yet, so response time is unmeasured |
| D Code extensibility | 74 | architecture.md with diagram, strings in 3 locale catalogs with a parity test, 112 test files, CI on 3 OS; no guide for adding an AI tool (harness) or an LLM provider |
| E Legal safety | 80 | MIT file recognized, no tracked secrets (`committed_secret_paths` empty), dev-only dependencies, Pretendard license shipped, `docs/third-party-notices.md`; SECURITY.md contradicts the notarization status |
| F Long-term operation | 78 | Tagged releases with build attestation, CHANGELOG, dependabot, CODEOWNERS (one person), every workflow sets `permissions:` (15 at the top, the QA bot per job); actions are pinned inconsistently (tags and SHAs mixed) |

## Defects (must fix)

1. **E6/A6 trust: stale signing claims.** `SECURITY.md:21` says release binaries "are not code-signed or notarized"; macOS dmgs are Developer ID signed and notarized (`README.md:108`, `docs/release.md:23`). The public site still says "ad-hoc signed, not notarized" and tells users to run `xattr -dr com.apple.quarantine` (`site/index.md:76`, `site/ko/index.md:76`, `site/zh/index.md:76`, `site/docs/release.md:23`), and `README.ko.md:56` and `README.zh-CN.md:56` say the same, while their own line 108 says the opposite. Only `README.md` and `docs/release.md` are right.
2. **Hand copies of docs.** `site/docs/{architecture,claude-cli,closed-networks,providers,release}.md` are tracked copies of `docs/*.md`; 4 of 5 already differ (`release.md` by 28 lines). Cause of defect 1.
3. **Installer residue in the repo root.** `PROJECTOPS-SETUP-GUIDE.md` is a Korean-language quick-start for the projectops installer, in the root of an English-only public project; nine `.github/workflows/PROJECT-COMMON-*.yaml` files with their own docs also come from it. A first-time visitor sees a Korean file next to README.md.

## Notes from a first-time contributor

(Walked from the README and CONTRIBUTING without running the build; D checks used the local clone read-only.)
- Where I got stuck: CONTRIBUTING says commits are "Conventional Commits" (`feat:`, `fix:`) and the version is computed from them, but `git log` shows `<title> : <type> : <detail> <issue url>` on every maintainer commit. `changelog_manager.py:598-603` accepts both, so nothing breaks, but I could not tell which one to copy.
- Where I hesitated: I want to add support for another AI tool. The table says "How an AI tool is connected: `src/harness/` and `templates/`", and there are 5 tools (Claude Code, Codex, Cursor, omp, pi), but no "add a tool" steps like the "Adding a language" section has.
- Where I hesitated: CONTRIBUTING links the `good first issue` label as the starting place; the 20 most recent issues carry none, and I could not check older ones (sample only).
- What would have helped: one linked past PR that added a harness or provider.
- What worked: `bun run typecheck && bun test` in AGENTS.md and CONTRIBUTING, the "When CI fails" table, `bun src/ui/server.ts --mock` to try the UI without touching anything, and the architecture-rule failure message that names the rule and line.

## Maturity: currently stage 2 → prerequisites for stage 3

Stage 1 M items are met (A1, A2, A5, A6, E2, F1) and so are stage 2 M items (C1, C2 forms because `app`, D6; C9/C10 are `ai`/`template` only, and AGENTS.md exists anyway). Stage 3 needs evidence of real outside contributors; there is none (all 20 sampled issues and PRs are by the owner), so do not build governance. Prerequisites for 3: a second maintainer (CODEOWNERS has one name, `.github/CODEOWNERS`), measure time to first response once the first outside issue arrives, keep CoC (already present).

## Improvements (by impact)

| Rank | Action | Axis | Grade | Expected effect |
|---|---|---|---|---|
| 1 | Replace the "not notarized / ad-hoc" text in `SECURITY.md:21`, `site/index.md:76`, `site/ko/index.md:76`, `site/zh/index.md:76`, `site/docs/release.md:23`, `README.ko.md:56`, `README.zh-CN.md:56`; keep Windows exe "not code-signed" | E, A | file edit | users stop being told to bypass Gatekeeper; no contradiction between SECURITY and README |
| 2 | Generate `site/docs/*.md` from `docs/*.md` in `pages.yml` (copy step) and remove the tracked copies | E, F | file edit + workflow | one source; defect 1 cannot return |
| 3 | Move `PROJECTOPS-SETUP-GUIDE.md` out of the root (or drop it) and write the README-facing files in English only | A | file move | clean root for visitors; needs the lead's call because projectops installs it |
| 4 | Show the payoff on the first screen: a short GIF of one tool saving a note and a second tool recalling it | A, B | draft (screenshot/GIF needs the real app) | explains "one memory" in 3 seconds; `docs/images/first-run.gif` shows setup, not the benefit |
| 5 | Add measured numbers to the README: setup time on a clean Windows and macOS machine, brain size after N sessions, recall time | B | needs measurement | proof of value; do not invent, the E2E scripts already run clean installs and could log timings |
| 6 | Write "Adding an AI tool" and "Adding an LLM provider" sections in CONTRIBUTING with a link to one past PR | D, C | file edit | removes the D2 gap; matters once the first outside contributor shows up |
| 7 | Align CONTRIBUTING's commit section with the real commit format (or say both are accepted) | C | file edit | no contributor confusion |
| 8 | Sync README.ko/zh-CN with English (18 vs 21 headings, 235 vs 261 lines: "No key needed to start" and "The four AI tools" are missing) | A | draft | translations at the same level |
| 9 | Pin the actions of the repo's own workflows (`ci.yml`, `e2e*.yml`, `pages.yml`, `release.yml`) to a commit SHA like the 11 uses that already are; the installed `PROJECT-COMMON-*` files are left to upstream | F | workflow edit | supply-chain hardening, F6 |
| 10 | Confirm private vulnerability reporting is switched on (SECURITY.md relies on it); if not, switch it on | E | owner/lead action | SECURITY promise holds |

## What works well

- README first screen: logo, one bold sentence ("Your AI coding tools, sharing one memory"), who it is for, language switch, 3 informative badges, a "Get started" table by intent (alone, join team, invite, try with mock data) before any detail.
- "Why not set it up by hand?" is a before/after table that says what the tool does that a person would get wrong. "Is it for you?" lists who should not use it (`README.md:108`), which most projects never write.
- Honesty: the unsigned Windows exe is stated with the verification path (sha256, build attestation), not hidden.
- CONTRIBUTING is practical and enforced: CI-failure table, architecture rules that print the line, one tested path for adding a language (`test/locales.test.ts`).
- AGENTS.md is 5 lines and sets a clear policy for AI-written PRs ("name the tool, run typecheck and test, you answer for every line").
- Issue forms (bug, feature, question), `blank_issues_enabled: false`, security contact link, PR checklist tied to the repo's own rules.
- Release pipeline: signed and notarized macOS dmgs, attestation, virus scan workflow, several releases a day (v0.20.0 to v0.22.1 on 2026-12-19) with a CHANGELOG.

## What we could not check

- Owner goal (not asked); the plan above assumes real users first.
- Older issues: only the 20 most recent were sampled (all by the owner), so `good first issue` usage and time to first response are unmeasured.
- Whether private vulnerability reporting is enabled (the API call is not in the CLI).
- Repository settings (branch protection, Pages source, who can approve fork workflow runs): not visible through `collect`.
- Dependency licenses of what ships inside the exe (Bun runtime, gbrain, webview-bun): only the `package.json` dev dependencies were read; `docs/third-party-notices.md` was not compared against the actual bundle.
- Star/fork growth sources and any social proof: no data (2 stars, 2 forks on day 15).
- `unsupported_manifests`: none; `committed_secret_paths`: none; no truncation or capped output in `collect` or `local-facts`.
