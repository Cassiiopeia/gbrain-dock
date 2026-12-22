# Screenshots and install

GBrain-Dock puts gbrain on your computer in one click, keeps it running, connects your AI tools and summarizes sessions, even on closed networks.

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
