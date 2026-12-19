---
layout: home
title: GBrain-Dock
hero:
  name: GBrain-Dock
  text: "One-click gbrain for your computer"
  tagline: "Your AI coding tools, sharing one memory. Installs gbrain, keeps it running, connects your tools and summarizes sessions, even on closed networks."
  image:
    src: /logo.svg
    alt: GBrain-Dock
  actions:
    - theme: brand
      text: Download
      link: https://github.com/Cassiiopeia/gbrain-dock/releases/latest
    - theme: alt
      text: Quick start
      link: /#install
    - theme: alt
      text: GitHub
      link: https://github.com/Cassiiopeia/gbrain-dock
features:
  - title: "One brain per computer"
    details: "Notes and sessions stay on your machine. The gbrain server listens on 127.0.0.1 only."
  - title: "One-click setup"
    details: "Installs bun, gbrain, a local embedding model and starts the server. No admin rights, everything lives in your user folder."
  - title: "Connects your AI tools"
    details: "Finds Claude Code, Codex, Cursor, omp and pi profiles, previews the change, connects them and can disconnect again."
  - title: "Session summaries"
    details: "Conversations from your tools are saved and summarized in the background into searchable worklog pages."
  - title: "Any LLM"
    details: "OpenAI, Anthropic, Gemini, claude -p, Ollama, or your own OpenAI- or Gemini-compatible gateway."
  - title: "Closed-network ready"
    details: "Proxy, company CA, TLS switch, npm mirror, Ollama mirror and a self-hosted update feed are all settings."
  - title: "Tray and self-update"
    details: "Status in the tray, health checks every 5 minutes with automatic repair, updates with rollback."
  - title: "English, 简体中文, 한국어"
    details: "The management page, tray and CLI speak three languages."
---

<div class="home-section">

## Screenshots

<div class="shot"><img src="/images/dashboard.png" alt="Dashboard"></div>

<div class="shot"><img src="/images/first-run.gif" alt="First run: the automatic install, step by step"></div>

<div class="shots">
<figure><img src="/images/harnesses.png" alt="AI tools: preview before any change"><figcaption>AI tools: preview before any change</figcaption></figure>
<figure><img src="/images/onboarding.png" alt="Setup: LLM choice and automatic install"><figcaption>Setup: LLM choice and automatic install</figcaption></figure>
<figure><img src="/images/folders.png" alt="Documents indexed on a schedule"><figcaption>Documents indexed on a schedule</figcaption></figure>
<figure><img src="/images/settings.png" alt="Settings: ports, language, company network"><figcaption>Settings: ports, language, company network</figcaption></figure>
</div>

## Install {#install}

<div class="downloads">
<a href="https://github.com/Cassiiopeia/gbrain-dock/releases/latest/download/gbrain-dock.exe">Windows (.exe)</a>
<a class="alt" href="https://github.com/Cassiiopeia/gbrain-dock/releases/latest">macOS (.dmg)</a>
</div>

### Windows 10/11 (x64)

1. Download `gbrain-dock.exe` from the latest release.
2. Double-click it. It copies itself to `%LOCALAPPDATA%\gbrain-dock\` and opens the setup page.
3. Choose your LLM provider, press **Test connection**, then **Save**.

SmartScreen may warn because the exe is not code-signed: choose **More info → Run anyway**. Verify with `gbrain-dock.exe.sha256` from the same release.

### macOS 12+ (Apple Silicon or Intel, experimental)

1. Download `GBrain-Dock-<version>-macos-arm64.dmg` (Apple Silicon) or `-macos-x64.dmg` (Intel).
2. Open the dmg and drag **GBrain-Dock** into **Applications**.
3. Start it; the setup page opens in your browser.

Release dmgs are signed with a Developer ID certificate and notarized, so the first start needs no workaround. Releases from before notarization and builds made by a fork are only ad-hoc signed; for those, use right-click → **Open**, or run `xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app`.

## Closed networks

Behind a proxy, TLS inspection or without direct internet? Every outbound request GBrain-Dock makes, and every process it starts, follows these settings.

- Proxy and no-proxy list
- Company CA file (or, as a last resort, TLS verification off)
- npm registry mirror and Ollama download mirror
- Remote Ollama on another computer for embeddings
- Self-hosted update feed with an optional token

[Read the closed-network guide →](/docs/closed-networks)

</div>
