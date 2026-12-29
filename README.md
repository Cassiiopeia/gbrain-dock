<div align="center">

<img src="assets/ui/logo.svg" width="80" height="80" alt="">

# GBrain-Dock

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
  <img src="docs/images/dashboard.png" alt="Dashboard: health check, gbrain server, Ollama, embedding model and LLM" width="100%">
</picture>

**Your AI coding tools, sharing one memory.** GBrain-Dock puts [gbrain](https://github.com/garrytan/gbrain) on your computer in one click, keeps it running, connects your tools to it and saves your sessions (summarized once you connect an AI model), even on closed networks.

For people who want the AI coding tools on their computer to remember the same notes and conversations, without setting up a knowledge server by hand.

English | [한국어](README.ko.md) | [简体中文](README.zh-CN.md)

**Website and docs: https://cassiiopeia.github.io/gbrain-dock/**

[![CI](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Cassiiopeia/gbrain-dock?sort=semver)](https://github.com/Cassiiopeia/gbrain-dock/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>



## Get started

| I want to... | Do this |
|---|---|
| Use it on my own computer | Install below, then choose **Use it alone on this PC** |
| Join my team's knowledge store | Install below, choose **Join a team store** and open the invite file your manager sent |
| Invite a teammate | **Brains → Invite a teammate** on a team brain you manage |
| Try it without touching anything | Run the management page with mock data: in a clone of this repository, `bun install`, then `bun src/ui/server.ts --mock` (add `--port 3199` if GBrain-Dock is already running) |

### Windows 10/11 (x64)

1. Download `gbrain-dock.exe` from the [latest release](https://github.com/Cassiiopeia/gbrain-dock/releases/latest).
2. Double-click it. It copies itself to `%LOCALAPPDATA%\gbrain-dock\` and opens the setup page.
3. Choose your LLM provider, press **Test connection**, then **Save**.

SmartScreen may warn because the exe is not code-signed: choose **More info → Run anyway**. Check the download against `gbrain-dock.exe.sha256` from the same release if you want to be sure.

Where a file was built: release files carry a GitHub build attestation. With the [GitHub CLI](https://cli.github.com/), `gh attestation verify gbrain-dock.exe --repo Cassiiopeia/gbrain-dock` (or the dmg, or `latest.json`) proves the file was built by this repository's release workflow. Before publishing, the workflow scans the files with Microsoft Defender and ClamAV; the release notes link VirusTotal reports when the repository has a VirusTotal key.

### macOS 12+ (Apple Silicon or Intel)

1. Download `GBrain-Dock-<version>-macos-arm64.dmg` (Apple Silicon) or `-macos-x64.dmg` (Intel) from the [latest release](https://github.com/Cassiiopeia/gbrain-dock/releases/latest).
2. Open the dmg and drag **GBrain-Dock** into **Applications**.
3. Start it. The setup page opens in your default browser.
4. Ollama is installed for you when none is found; an Ollama in `/Applications`, Homebrew or already running is used as it is.

#### macOS: first start (Gatekeeper)

Release dmgs are signed with a Developer ID certificate and notarized by Apple, so the first start needs no workaround. Releases published before notarization was added, and builds made by a fork, are only ad-hoc signed: macOS then blocks the first start with "cannot be opened because the developer cannot be verified". Use one of these once:

- In Finder, **right-click GBrain-Dock → Open**, then **Open** in the dialog; or
- **System Settings → Privacy & Security → Open Anyway**; or
- in Terminal:

  ```sh
  xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app
  ```

## First run

A short guide explains the knowledge store, asks how you want to use it, and then does each step, checking what is already there.

<p><img src="docs/images/first-run.gif" alt="First run guide: what a knowledge store is, then how you want to use it" width="80%"></p>

This app joins a team store; a team store itself is a gbrain HTTP server that someone runs.

## What it does

On first start GBrain-Dock asks which LLM to use, then runs these steps on its own (5–10 minutes, mostly downloads). Steps that are already done are skipped.

| Step | What happens |
|---|---|
| Checks and ports | Finds what is missing; moves off ports 3131/3132 if something else uses them |
| bun, gbrain | Downloads the runtime and installs gbrain (through your npm mirror if set) |
| Brain | Creates your brain and points gbrain at the LLM you chose |
| Ollama, embedding model | Installs a local embedding model for search (about 2.3 GB) |
| Server | Starts the gbrain server on `127.0.0.1` |
| AI tools | Connects only the Claude Code, Codex, Antigravity, Cursor, omp and pi profiles you tick |
| Documents folder | Creates `~/gbrain` and indexes what you put there |
| Autostart | Starts GBrain-Dock at sign-in (Windows Run key, macOS LaunchAgent) |

Afterwards it checks everything every 5 minutes and repairs what stopped. Restart your AI tools once after the first setup.

## Why not set it up by hand?

You can: gbrain is a normal npm package. GBrain-Dock does the parts that are easy to get wrong and tedious to keep right.

| By hand | With GBrain-Dock |
|---|---|
| Install a runtime and gbrain, create the brain, start the server, keep it running after a reboot or a crash | One download; the steps above, then a check every 5 minutes that repairs what stopped |
| Install Ollama, pull an embedding model, point gbrain at it | Part of the setup, with proxy, CA and download-mirror settings for restricted networks |
| Edit the MCP configuration of each AI tool and remember what you changed | A preview first, edits only inside marked blocks, a backup and a receipt, and a switch that disconnects again |
| Keep API keys in plain-text config files or shell profiles | Stored with Windows DPAPI or the macOS Keychain, masked in the UI, never logged |

## Is it for you?

It is built for the AI tools on one computer to share a local memory, with optional team stores to search beside it. It is probably not what you want if:

- you want this app to install and serve a team's store: you can join one, but not host one yet ([#63](https://github.com/Cassiiopeia/gbrain-dock/issues/63));
- you run Linux: there is no Linux build ([#13](https://github.com/Cassiiopeia/gbrain-dock/issues/13));
- your policy requires a signed Windows binary today: the exe is not code-signed ([#12](https://github.com/Cassiiopeia/gbrain-dock/issues/12)); the macOS app is signed and notarized.

## Features

| Screen | What you get |
|---|---|
| **Memory** | Search everything the brain holds by meaning or by exact words, choose how many results, open a page and delete it. |
| **Documents** | Index folders on a schedule. **Find recommended folders** scans the PC for document folders and groups them for you; only folder paths, counts and file names are looked at, never file contents. |
| **Sessions** | Conversations from your AI tools are saved; with an AI model connected they are summarized in the background (several at once, with a fallback model). Failed summaries are listed with the reason; old raw sessions are cleaned up. |
| **Import past conversations** | Bring earlier omp, pi, Claude Code, Codex and Antigravity CLI sessions into the brain as pages. There is no file size limit; a single line over 2 million characters is skipped. |
| **Brains** | Connect one or more team brains (a gbrain HTTP server) and search them together with your own; if you manage one, issue, change and revoke each member's key per project. Team brains are only searched: summarizing and indexing stay on your PC. |
| **AI tools** | Finds the Claude Code, Codex, Antigravity, Cursor, omp and pi profiles on the PC, connects them with a preview first, and disconnects them again. |
| **Updates** | On Windows GBrain-Dock updates itself from GitHub Releases (automatic, or on demand with a rollback); on macOS the signed app replaces itself too (otherwise download the new dmg); gbrain itself is updated with a backup and rollback. |
| **Logs, tray** | One merged log view you can export with secrets masked; a tray icon with status, open, feedback and quit. |
| **Feedback** | **Send feedback** opens a GitHub issue with your system details and screenshots filled in. |
| **Uninstall** | **Settings → Delete everything** (or Windows **Settings → Apps**): shows a plan first, removes only what GBrain-Dock created, backs up your data before deleting any, then checks nothing is left. |

## Choosing an LLM

### No key needed to start

First setup asks for no model and no key. gbrain's keyword and graph search work without one, and your own Claude Code, Codex, omp or pi does the thinking through the MCP connection. A model is used only by the background features GBrain-Dock runs itself (worklog summaries, automatic fact extraction); they stay off until you choose a provider below, and where one is empty the screen says why and links to this setting.

### AI tools

Setup finds each tool (default folder, every `~/.claude-*` / `~/.codex-*` / `~/.gemini-*` profile, `CLAUDE_CONFIG_DIR` / `CODEX_HOME`), lists the ones it found with a tick each, and connects them with one yes. A tool that is not installed is listed as not installed, not as an error. Connecting twice changes nothing; disconnecting restores the files gbrain-dock wrote to, keeping your own MCP entries and comments, and removes a file only when gbrain-dock created it and nothing else is in it.

| Tool | MCP connection | Recall and capture | Notes |
|---|---|---|---|
| Claude Code | `mcpServers.gbrain` in `~/.claude.json` | brain-first instructions; conversations saved by GBrain-Dock from the session files | `claude mcp list` shows it as Connected |
| Codex | marked block in `config.toml` | brain-first instructions; conversations saved by GBrain-Dock from the session files | needs `codex login` before a question can be asked |
| omp | `mcp.json` in the profile | recall extension and instructions block | needs `bun` on `PATH` (macOS, Linux): setup shows the line to add. Your shell profile changes only if you add it from the AI tools page (macOS, undoable) |
| pi | `mcp.json` in the profile | recall extension and instructions block | pi versions without `pi mcp add` have no MCP client: only the recall extension works |
| Antigravity | `mcpServers.gbrain` in `~/.gemini/config/mcp_config.json` | brain-first block in `GEMINI.md`; conversations are not saved automatically | not yet checked against a real install |
| Cursor | `mcpServers.gbrain` in `~/.cursor/mcp.json` | MCP only; no global rules file | run `gbrain setup cursor` in a project for its rules |

**Saving conversations** is switched on at the end of first setup (after an update, on the dashboard). GBrain-Dock then saves what you and the tool wrote within a few minutes after a conversation pauses; Cursor and Antigravity conversations are not saved automatically (past Antigravity CLI conversations can be imported).

`bun scripts/e2e-tools.ts --brain` repeats this check in a throwaway home without touching your real profiles.

### Providers

The setup page and **Settings → LLM** list these providers. The API key is shown masked (an eye button reveals it) and is stored with Windows DPAPI or the macOS Keychain, never in plain text.

| Group | Provider | Needs | gbrain model prefix |
|---|---|---|---|
| Commercial | OpenAI | API key | `openai:` |
| Commercial | Anthropic | API key | `anthropic:` |
| Commercial | Google Gemini | API key | `google:` |
| Commercial | claude CLI | a logged-in `claude` | `claude-cli:` |
| Gateway | Custom OpenAI-compatible endpoint | base URL, usually a key | `openai:` + base URL |
| Gateway | Custom Google-compatible endpoint | base URL, usually a key | `google:` + base URL |
| Local or shared | Ollama | a running Ollama, on this or another computer | `ollama:` |

With a key entered, the model list is fetched from the provider. **Test connection** sends one short prompt and shows the answer, the model and the time it took. See [docs/providers.md](docs/providers.md) for each provider.

### Private model gateway (example)

Most internal gateways (vLLM, LiteLLM, Azure OpenAI proxies, OpenRouter-style gateways) speak the OpenAI API. Pick **Custom OpenAI-compatible endpoint** and fill in:

| Field | Example |
|---|---|
| Base URL | `https://llm.example.internal/v1` |
| Model | `my-gateway/model-a` |
| API key | the key your gateway issued |

Then open **Settings → Network** if your network needs it: proxy (`http://proxy.example.internal:8080`), no-proxy list, a CA file (`/path/to/network-ca.pem`), an npm registry mirror, an Ollama download mirror, and, as a last resort, turning TLS verification off. [docs/closed-networks.md](docs/closed-networks.md) walks through a fully closed network.

### Using `claude -p`

If [Claude Code](https://docs.claude.com/en/docs/claude-code) is installed and logged in, choose **claude CLI**. GBrain-Dock and gbrain then call `claude -p` for summaries and query expansion, so no separate API key is needed. Set the path to `claude` in the same form if it is not on `PATH`. Details: [docs/claude-cli.md](docs/claude-cli.md).

## Everyday use

- **Management page**: click the tray icon (Windows), or start GBrain-Dock again.
- **Find things**: **Memory** searches by meaning or by exact words.
- **Add documents**: add folders in **Documents** (or use **Find recommended folders**), or drop files into `~/gbrain`.
- **Bring in old conversations**: **Sessions → Import past conversations**.
- **Disconnect an AI tool**: switch off that profile in **AI tools**; it will not be reconnected.
- **Updates**: automatic when switched on in **Settings**; **gbrain-dock update --apply** does it by hand (Windows). On macOS use **Update now** on the Updates screen; 0.35.x and earlier need the new dmg once.
- **Feedback**: **Send feedback** in the header or the tray menu opens a prefilled GitHub issue.
- **Autostart**: switch it off in **Settings** or the tray menu.

### Command line

The same binary is a CLI. On Windows it is `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe`; on macOS `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`.

> On Windows the exe is a window program, so it has no console of its own: it prints to the terminal that started it, but cmd and PowerShell do not wait for it and a plain run sets no `%ERRORLEVEL%`. In a script pipe it (`gbrain-dock doctor | Out-String`) or use `start /wait` / `Start-Process -Wait`.

> You never have to edit `config.json` or type these commands yourself: change settings on the Settings screen, or ask your AI agent, which runs the command for you. The commands are listed for agents and scripts. Enter keys and tokens on the screen, not in a chat.

```sh
gbrain-dock doctor                         # check everything; each failed item says what to run next
gbrain-dock config                         # show config.json
gbrain-dock config --set network.proxy=http://proxy.example.internal:8080 --apply
gbrain-dock secret set api-key --stdin --apply   # store a key from stdin (never from the command line)
gbrain-dock update --apply                 # install the newest GBrain-Dock release (Windows)
gbrain-dock harness remove --apply         # disconnect the AI tools (only what GBrain-Dock added)
gbrain-dock harness replace --harness claude-code --profile <folder> --apply   # swap a tool's own gbrain entry for GBrain-Dock's (file backed up first)
gbrain-dock harness restore --harness claude-code --profile <folder> --apply   # put that entry back from the backup
gbrain-dock help
```

Logs are in `~/.gbrain-dock/logs/`, or open the **Logs** page.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `unable to get local issuer certificate`, `SELF_SIGNED_CERT_IN_CHAIN` | Your network inspects TLS. Set the network's CA in **Settings → Network**, or `gbrain-dock config --set paths.caFile=/path/ca.pem --apply` |
| A setup step fails | Press **Retry** (resumes from that step) or **Manual steps** (shows the commands) |
| "Port in use" | `gbrain-dock config --set port=<free port> --apply` |
| An AI tool does not see the brain | Quit that tool completely and start it again |
| Ollama or the embedding model does not download | Set an Ollama download mirror in **Settings → Network**, or install Ollama yourself and set `paths.ollama` |
| `DATABASE_URL` is set on this computer for another program | Start the app without that variable |
| Anything else | `gbrain-dock doctor`, then the logs in `~/.gbrain-dock/logs/` |

## Uninstall

Use **Settings → Delete everything** in the app (macOS and Windows), or `gbrain-dock uninstall --apply`. On Windows **Settings → Apps → Installed apps → GBrain-Dock → Uninstall** opens the same choices. It first shows a plan: what will be deleted, what is kept and why, and where the backup goes.

| Choice | Removed |
|---|---|
| Nothing extra (default) | the program, autostart, tray and Start menu entry, the AI tool connections GBrain-Dock added; settings, brain and Ollama stay, so a reinstall picks up where you left off |
| Settings and API key | `~/.gbrain-dock/` without its `backups` folder (`--remove-data`) |
| Backups | `~/.gbrain-dock/backups/`, the brain before gbrain updates and the original AI tool files, cannot be undone (`--remove-backups`) |
| Brain | `~/.gbrain/`, your saved pages and memories, cannot be undone (`--remove-brain`) |
| Ollama and models | the Ollama GBrain-Dock installed and its models folder; the rest of `~/.ollama` (your keys) stays (`--remove-ollama`) |

- Only what GBrain-Dock created is deleted. A gbrain, Ollama, documents folder or AI tool entry you had before stays, even with the options above; the plan lists each one with the reason.
- Before data is deleted, a copy goes to `~/gbrain-dock-uninstall-backup-<time>/`. If the disk has too little room for it, nothing is deleted and you are told how much is missing.
- At the end it checks for leftovers (files, login entry, running processes) and lists any it could not remove.
- `gbrain-dock uninstall` without `--apply` only shows the plan.

**macOS: do not just drag the app to the Trash.** Nothing runs after that, so the login entry and AI tool connections stay behind. Use **Settings → Delete everything** first, then drag the app to the Trash. If you already dragged it, run this one line:

```sh
curl -fsSL https://raw.githubusercontent.com/Cassiiopeia/gbrain-dock/main/scripts/uninstall-mac.sh | sh
```

It downloads the latest release, checks its sha256, shows the plan and asks before it deletes anything.

## Safety

- GBrain-Dock edits and removes only what it added. Connections you made yourself and files you edited by hand are left alone.
- Files are backed up to `~/.gbrain-dock/backups/` before they change.
- Before gbrain is updated, the brain is copied to `~/.gbrain-dock/backups/` (a brain on PostgreSQL is dumped). If that copy cannot be made, for example on a full disk, nothing is changed and the screen says why. The two newest of these copies are kept (three on PostgreSQL); backups you made are never counted or removed. An update of GBrain-Dock itself does not touch the brain.
- The gbrain server and the management page listen on `127.0.0.1` only.
- Keys are never printed or logged. See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Documentation

Full site: **https://cassiiopeia.github.io/gbrain-dock/**

- [LLM providers](docs/providers.md)
- [Closed and internal networks](docs/closed-networks.md)
- [Custom setup and silent install](docs/custom-setup.md)
- [Releases and the update feed](docs/release.md)
- [Using the claude CLI](docs/claude-cli.md)
- [Architecture](docs/architecture.md)
- [Third-party notices](docs/third-party-notices.md)
- [Contributing](CONTRIBUTING.md), including how to add a language

## License

[MIT](LICENSE). 

<sub>gbrain is its own project by garrytan, with its own license. GBrain-Dock is independent.</sub>

---

<!-- AUTO-VERSION-SECTION: DO NOT EDIT MANUALLY -->

<!-- AUTO-VERSION-SECTION: DO NOT EDIT MANUALLY -->
## Latest version : v0.44.5 (2026-12-29)

[View the full version history](CHANGELOG.md)
