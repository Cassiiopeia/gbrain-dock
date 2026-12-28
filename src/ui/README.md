# Management page (`src/ui/`, `assets/ui/`)

## Layout

- `src/ui/server.ts`: the UI request handler (`createUiHandler`). Static files in `assets/ui/` are bundled with `with { type: "text" }` so they live inside the single binary.
  - **Product path**: `gbrain-dock serve` mounts the UI on `config.uiPort` (default 3132) next to the engine API. `/api/v1/*` is the engine API; everything else (`/`, `/app.js`, `/api/*`) is the UI.
  - **Development**: `bun src/ui/server.ts --mock --port <p>` (mock data) or `bun src/ui/server.ts --port <p> [--home <dir>]` (talks to a running `gbrain-dock serve` over HTTP).
- `src/ui/engine-adapter.ts`, `src/ui/engine-llm.ts`: turn engine results into UI types. LLM choice, connection test and save live in `engine-llm.ts`.
- `src/ui/api.ts`: the single link between the UI server and the engine. The mock store (`src/ui/mock/`) is only loaded with `--mock` and is not part of the binary.
- `src/ui/tray.ts`, `src/ui/tray-hints.ts`: the Windows tray icon and its one-time balloon hints.
- `src/ui/window/*`: the management window. On Windows a WebView2 window (`ui-window`), then an Edge app window, then the default browser; on macOS the default browser.
- `assets/ui/`: plain HTML/CSS/JS, dark and light themes, no framework. `views/llm.js` is the provider form shared by onboarding and settings.

## Why the adapter calls the engine API

The adapter calls the engine API through `EngineClient` (`src/serve/client.ts`) instead of calling command functions. Inside `gbrain-dock serve` the client's `fetch` calls the engine handler in-process (no socket); the standalone UI server uses the same client over HTTP. Work that needs the brain to itself (init, AI settings, token issue, restarts) must go through serve's maintenance queue, which the engine API guarantees.

When a maintenance job is already running the engine returns `409 already_running`, and the UI passes it on with a message.

## Security model

1. **Loopback only**: the server binds `127.0.0.1`; a `Host` header other than `127.0.0.1:<port>` or `localhost:<port>` gets `403`.
2. **Token**: every `/api/*` request (GET included) needs the `X-GBRAIN-DOCK-Token` header. The value equals `<stateDir>/run/ui-token`. The served page does not contain it: whoever opens the page asks for a one-time code with that token, puts the code in the address, and the page trades it for the token at `POST /api/session` (`session.ts`). Only the mock screen writes the token into the page.
3. **State changes**: `POST`, `PUT` and `DELETE` also need `Content-Type: application/json` and a loopback `Origin`.
4. **Secrets**: API keys and the update token are write-only through the regular routes and never logged. The LLM form shows the stored key masked; revealing it is an explicit request from this page only.

## Why a PowerShell tray helper on Windows

| Option | For | Against | Chosen |
|---|---|---|---|
| PowerShell `WinForms.NotifyIcon` helper (`tray.ts`) | No native dependencies; built into Windows 10/11; icons drawn in memory | ~300 ms start, one helper process | **yes** |
| `bun:ffi` to `Shell_NotifyIconW` | one process | hidden window, `WNDPROC` callback and message loop under Bun's GC; a fault takes the whole process down | later |
| npm tray packages | proven in Node/Electron | ship native binaries that do not run well from inside a compiled Bun binary | no |

Protocol: parent → tray on stdin, one JSON object per line (`{"type":"state",...}`, `{"type":"balloon",...}`); tray → parent on stdout (`{"action":"open_ui|restart|toggle_autostart|quit"}`). Menu labels are passed in `GBRAIN_DOCK_TRAY_LABELS` (JSON), never inside the `String.raw` script, because `bun build` escapes non-ASCII text there (rule `no-non-ascii-in-string-raw`).

## Run

```sh
gbrain-dock serve                                # product path: http://127.0.0.1:<uiPort>
gbrain-dock ui-window                            # open the running serve's page in the management window
bun src/ui/server.ts --mock --port 3294          # mock mode
bun src/ui/server.ts --port 3294 --home <dir>    # development UI against a running serve
```
