# Changelog

**Current version:** 0.6.0  
**Last updated:** 2026-12-13T13:57:37Z  

---

## [0.6.0] - 2026-12-13

**PR:** #57  

**New features**
- Connect team brains and search them with yours
- Issue and revoke team keys per project
- New Brains screen with quick brain switch

**Documentation**
- Team brains in the feature list

---

## [0.5.1] - 2026-12-13

**PR:** #48  

**Bug fixes**
- Settings changed while running now apply

**Other**
- Clean install and removal are tested

---

## [0.5.0] - 2026-12-13

**PR:** #44  

**New features**
- Turn off the automatic new-version checks
- Agents can change settings for you

**Bug fixes**
- Summary failures are reported correctly
- No "done" message for stopped or off runs
- Address and path fields are no longer cut off

**Documentation**
- Sample file listing every setting

---

## [0.4.1] - 2026-12-13

**PR:** #41  

**Bug fixes**
- Local models without an API key show as ready
- Session list table is readable again
- macOS disk image can be built again

**Other**
- Tests pass on Windows, macOS and Linux

---

## [0.4.0] - 2026-12-11

**PR:** #32  

**New features**
- Much larger console: backfill, concepts, feedback form, dashboard cards and update banner
- Session summaries, logs view and background maintenance
- Connect Antigravity, plus several profiles for Codex and pi
- macOS gets a manual update link, a safe sign-in start check and Ollama install support
- Project site on GitHub Pages in English, Korean and Chinese

**Bug fixes**
- Automatic update no longer retries every day on macOS
- Sign-in start refuses a temporary app location on macOS

**Improvements**
- One shared layer decides OS-specific names, folders and commands

**Documentation**
- New issue forms, contributing guide, security notes and third-party notices

**Other**
- Project tooling updated to the latest template

---

## [0.2.0] - 2026-12-08

**PR:** #20  

**New features**
- The console, tray and CLI now speak English, Simplified Chinese and Korean
- Pick the language in Settings or during setup
- Use a shared Ollama on another computer for embeddings

**Bug fixes**
- A language change now updates every server-side text at once
- More reliable macOS disk image builds

**Improvements**
- The page respects the reduced-motion system setting

**Documentation**
- Screenshots and a first-run animation in every README
- Guides for adding a language and for a shared Ollama

**Other**
- Build workflows moved to current action versions

---

## [0.1.0] - 2026-12-04

**PR:** #1  

**New features**
- First release: install and run gbrain on one computer
- Connects Claude Code, Codex, Cursor, omp and pi
- Choose OpenAI, Anthropic, Gemini or the claude CLI
- Use an internal OpenAI- or Gemini-compatible LLM
- Connection test and masked API key with reveal
- Proxy, company CA, TLS and mirror settings
- Windows exe and macOS dmg (Apple Silicon and Intel)

**Documentation**
- README in English, Korean and Simplified Chinese
- Guides for providers, closed networks and claude -p

**Other**
- Tests and builds run on Windows, macOS and Linux

---

