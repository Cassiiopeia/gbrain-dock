# Architecture

GBrain-Dock is one Bun program compiled into a single binary (`gbrain-dock.exe`, or `gbrain-dock` inside `GBrain-Dock.app`). The same binary is the CLI, the background supervisor and the web UI server.

```mermaid
flowchart LR
  user([You]) -->|double-click / tray / browser| ui[Management page<br/>127.0.0.1:3132]
  ui -->|/api/*| adapter[UI engine adapter]
  adapter -->|engine API| serve[gbrain-dock serve<br/>supervisor]
  serve -->|starts, watches| gbrain[gbrain server<br/>127.0.0.1:3131]
  serve -->|starts, watches| ollama[Ollama<br/>embeddings]
  serve -->|queue| maint[Maintenance<br/>import · embed · summarize]
  maint --> llm[(Your LLM<br/>API · gateway · claude -p)]
  gbrain --> llm
  tools[Claude Code · Codex · Cursor · omp · pi] -->|MCP| gbrain
```

## Pieces

| Folder | Role |
|---|---|
| `src/cli.ts`, `src/commands/` | Commands. Each returns one JSON envelope (`ok`, `data`, `next`); `--apply` performs a plan, without it the command only plans |
| `src/core/` | Shared building blocks: config, secrets (DPAPI / Keychain / 0600 file), network (proxy, CA, TLS), LLM providers (`llm.ts`), downloads, autostart, self-update |
| `src/serve/` | The supervisor: owns the gbrain HTTP server, Ollama, the maintenance queue and the engine API |
| `src/onboarding/` | The first-run flow: ordered steps, each retryable, with a manual fallback text |
| `src/harness/` | Connecting AI tools: writes only marked blocks, keeps receipts and backups, never adopts what the user made, except a replace of a tool's own gbrain entry the user asks for per profile (backup first, restore puts it back) |
| `src/maintenance/` | Document import and discovery, embeddings, session summaries, past-conversation import, memory search |
| `src/feedback/`, `src/logs/` | Sending feedback as a GitHub issue; reading, merging and exporting logs |
| `src/ui/`, `assets/ui/` | The management page: plain HTML/CSS/JS embedded into the binary, served next to the engine API |
| `templates/` | Text written into AI-tool profiles |
| `scripts/` | Build (`build.ts`), macOS packaging (`package-macos.sh`), release feed (`release-feed.ts`) |

## Files on disk

| What | Windows | macOS |
|---|---|---|
| Program | `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe` | `/Applications/GBrain-Dock.app` |
| Settings, logs, backups, receipts | `%USERPROFILE%\.gbrain-dock\` | `~/.gbrain-dock/` |
| Brain (gbrain's own folder) | `%USERPROFILE%\.gbrain\` | `~/.gbrain/` |
| Default documents folder | `%USERPROFILE%\gbrain\` | `~/gbrain/` |
| Autostart | `HKCU\...\Run\gbrain-dock` | `~/Library/LaunchAgents/io.github.cassiiopeia.gbrain-dock.plist` |
| Secrets | DPAPI-encrypted files in the settings folder | login Keychain, service `io.github.cassiiopeia.gbrain-dock.<name>` |

## Principles

- **Plan, then apply.** Every change is shown first; `--apply` (or a button) performs it.
- **Own only what you wrote.** Edits are made inside marked blocks, with a receipt and a backup. Anything else is left alone, even if it looks related.
- **Loopback only.** The gbrain server, the engine API and the management page listen on `127.0.0.1`.
- **Secrets never leave the store.** They are read from stdin or the form, stored encrypted, masked in the UI and never written to logs or command lines.
- **Names in one place.** Product names live in `src/core/product.ts`, service URLs in `src/core/endpoints.ts`; architecture rules in `docs/architecture/rules/` keep it that way.
