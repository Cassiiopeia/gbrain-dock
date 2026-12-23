# Third-party notices

GBrain-Dock itself is [MIT](../LICENSE). Release binaries contain, and the app downloads, the components below. Each keeps its own license.

## Inside the release binaries

| Component | What it is used for | License | Source |
|---|---|---|---|
| [Bun](https://bun.sh) runtime | `bun build --compile` embeds it, so the exe and the macOS app run without a separate install | MIT; Bun also bundles components under their own licenses, listed on [Bun's licensing page](https://bun.sh/docs/project/licensing) | https://github.com/oven-sh/bun |
| [webview-bun](https://github.com/tr1ckydev/webview-bun) with [webview/webview](https://github.com/webview/webview) (`libwebview.dll`) | The native management window on Windows | MIT (Copyright 2017 Serge Zaitsev, 2022 Steffen André Langnes, 2024 Aritra Karak) | https://github.com/tr1ckydev/webview-bun |
| [pgvector](https://github.com/pgvector/pgvector) v1.0.0 (`vector.dll` on Windows, built by [our workflow](../.github/workflows/pgvector-windows.yml); `vector.dylib` on macOS, built in the release run by [this script](../scripts/build-pgvector-mac.sh); and its SQL files) | Vector search in the PostgreSQL that GBrain-Dock runs on Windows | PostgreSQL License; its text is in `assets/postgres/windows-x64/pgvector-LICENSE.txt` and is written next to the file | https://github.com/pgvector/pgvector |
| Microsoft Edge WebView2 loader (inside `libwebview.dll`) | Finds the WebView2 runtime that Windows provides | Microsoft's own license, shipped with the WebView2 SDK | https://developer.microsoft.com/microsoft-edge/webview2/ |

`webview-bun` is a development dependency, but its prebuilt `libwebview.dll` is embedded into the Windows exe at build time. `@types/bun` and `typescript` are development tools only and are not part of a release.

## Downloaded at run time (not shipped by this project)

GBrain-Dock fetches these from their own publishers when you set up. It does not redistribute them.

| Component | License | Notes |
|---|---|---|
| [gbrain](https://github.com/garrytan/gbrain) | its own license, set by that project | A separate project by garrytan; GBrain-Dock is independent of it |
| [PostgreSQL](https://www.postgresql.org) 17.12, from [EDB](https://www.enterprisedb.com/download-postgresql-binaries) | PostgreSQL License; the licence files of EDB's zip are kept next to the program | Downloaded only when you let GBrain-Dock set up PostgreSQL on this PC |
| [Ollama](https://ollama.com) | MIT | Installed from the Ollama download (or your configured mirror) |
| The embedding model you pull through Ollama | the model's own license | Check the model page before commercial use |
| The LLM you choose (OpenAI, Anthropic, Google, a gateway, ...) | the provider's terms | GBrain-Dock only sends the requests you configure |

## Corrections

If a notice is missing or wrong, open an issue or a pull request that edits this file.
