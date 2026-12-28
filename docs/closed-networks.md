# Closed and internal networks

> You never have to edit `config.json` or type these commands yourself: change settings on the Settings screen, or ask your AI agent, which runs the command for you. The commands are listed for agents and scripts. Enter keys and tokens on the screen, not in a chat.

GBrain-Dock downloads a few things on first setup and talks to an LLM afterwards. On a network with a proxy, TLS inspection, or no direct internet, set the values below in **Settings → Network** (or with `gbrain-dock config --set <key>=<value> --apply`). They apply to GBrain-Dock's own requests, to gbrain, and to the bun and Ollama processes it starts.

| Setting | Config key | Example |
|---|---|---|
| Proxy | `network.proxy` | `http://proxy.example.internal:8080` |
| No proxy | `network.noProxy` | `.example.internal,10.0.0.0/8` |
| Extra CA file (PEM) | `paths.caFile` | `C:\certs\network-ca.pem`, `/etc/ssl/network-ca.pem` |
| Verify TLS | `network.verifyTls` | `true` (default) |
| npm registry mirror | `network.npmRegistry` | `https://npm.example.internal/` |
| Ollama download | `ollama.releaseUrl` | `https://files.example.internal/ollama/ollama-windows-amd64.zip` |
| gbrain install source | `gbrain.installSource` | `https://files.example.internal/gbrain/gbrain.tar.gz` or a file path |
| Update feed | `update.source` | `https://files.example.internal/gbrain-dock/latest.json` |
| Update feed token | secret `update-token` | `gbrain-dock secret set update-token --stdin --apply` |
| Verify TLS for the update feed only | `update.verifyTls` | `true` (default) |
| Ollama models folder | `ollama.modelsDir` | `D:\ollama-models` |

Loopback addresses (`127.0.0.1`, `localhost`) never go through the proxy.

With `network.proxy` empty, a proxy set in the environment (`HTTPS_PROXY`) is used; `gbrain-dock doctor` shows and tests it.

To pre-fill or lock these values, on one computer or many, see [custom-setup.md](custom-setup.md).

## Every network call

`gbrain-dock doctor` lists which of these settings are active and tries the proxy and each mirror once.

| Call | Default address | Redirected by |
|---|---|---|
| Update feed and new program | `github.com` (this repo's releases) | `update.source` |
| bun runtime (only when none is installed) | GitHub releases of `oven-sh/bun` | nothing to set: when GitHub is blocked the runtime inside GBrain-Dock is used; or set `paths.bun` |
| gbrain source and updates | `github.com`, `api.github.com`, `raw.githubusercontent.com` (`garrytan/gbrain`) | `gbrain.installSource`: the gbrain "Source code (tar.gz)" archive on an internal server or disk, with the packages it names from GitHub next to it |
| gbrain's packages | `registry.npmjs.org` | `network.npmRegistry` |
| Ollama program | GitHub releases of `ollama/ollama` | `ollama.releaseUrl` |
| Embedding model | `registry.ollama.ai`, which redirects the files to `*.r2.cloudflarestorage.com` (allow both) | a remote Ollama (`ollama.url`, `ollama.remote`), or models copied by hand |
| LLM summaries and connection test | the chosen provider | `ai.baseUrl` |
| bun on PATH (macOS button) | writes a line to the shell file; downloads nothing | - |
| Send feedback | opens a prefilled GitHub issue page in the browser; the program sends nothing itself | the browser's own proxy |

The proxy and the extra CA apply to every call above that GBrain-Dock or its child processes make.

## What is downloaded, and from where

| What | Default source | Mirror setting |
|---|---|---|
| bun runtime | GitHub releases, else the runtime inside GBrain-Dock | `paths.bun` |
| gbrain and its packages | GitHub (`garrytan/gbrain`) and the npm registry | `gbrain.installSource` for gbrain, `network.npmRegistry` for its packages |
| Ollama | GitHub releases of `ollama/ollama` | `ollama.releaseUrl` |
| Embedding model | the Ollama model library | a remote Ollama (below), or pull the model into your Ollama by hand |
| GBrain-Dock updates (`latest.json` and the exe) | this repo's GitHub releases | `update.source` |

## Updates

GBrain-Dock reads `latest.json` from `update.source` (default: the newest GitHub Release), downloads the exe the feed names and checks its sha256 and its [release signature](release.md#release-signatures) before replacing anything. To serve updates yourself, copy `latest.json` and the exe from a release to an internal web server, make the feed's `url` point there (leave `sha256` and `signature` as they are), and set `update.source` to the feed URL. The server must speak https; for a certificate from your own CA set `paths.caFile`. If the server needs a token, store it with `gbrain-dock secret set update-token --stdin --apply`; it is sent only to the feed's own host. Automatic updates are switched on with `update.auto` (Settings → Updates). The feed format is in [release.md](release.md).

## TLS

Keep **Verify TLS** on and give the CA file instead whenever you can. The CA is passed as `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` to everything GBrain-Dock starts.

Turning verification off (`network.verifyTls=false`) makes every HTTPS connection from GBrain-Dock, gbrain and bun accept any certificate. Use it only to get past a broken inspection proxy while you find the CA, and turn it back on afterwards.

## Internal LLM

See [providers.md](providers.md#private-gateways). In short: **Custom OpenAI-compatible endpoint** or **Custom Google-compatible endpoint**, your gateway's base URL, model and key, then **Test connection**.

## Embeddings

gbrain needs an embedding model for search. The default is `ollama:embeddinggemma` (768 dimensions) on a local Ollama that GBrain-Dock installs and starts.

- **Local Ollama (default)**: `ollama.url` is `http://127.0.0.1:11434`. When GBrain-Dock installs Ollama it sets `paths.ollama` and `ollama.manage=true`, and then starts and watches `ollama serve` itself.
- **An Ollama you already run on this computer**: set `ollama.url` to it and leave `ollama.manage=false`.
- **A shared Ollama on another computer**: in **Settings → Network**, enter its address and tick *Ollama runs on another computer*, or run
  `gbrain-dock config --set ollama.url=http://ollama.lan:11434 --apply`, then
  `gbrain-dock config --set ollama.remote=true --apply`.
  GBrain-Dock then never downloads or starts Ollama here and never copies models onto this computer. It only checks that the address answers and lists the embedding model. Pull the model on that server (`ollama pull embeddinggemma`), and start the server with `OLLAMA_HOST=0.0.0.0` so other computers can reach it.

Remote Ollama servers behind a token and OpenAI-compatible embeddings endpoints are still open in [#3](https://github.com/Cassiiopeia/gbrain-dock/issues/3).

## A fully offline machine

In **Settings → Network**, turn off *Check the internet for new versions* (`update.check=false`). GBrain-Dock then asks for a newer GBrain-Dock or gbrain only when you press the check button. Every setting and its default is listed in [`config.sample.json`](https://github.com/Cassiiopeia/gbrain-dock/blob/main/config.sample.json).

1. Copy `gbrain-dock.exe` (or the dmg) to the machine.
2. Provide an npm mirror and set `network.npmRegistry` (the install probes the mirror and `registry.npmjs.org`, tries the one that answers first and then the other, retries once when a slow registry fails to resolve a package, and resumes a cut download).
   For gbrain itself put its "Source code (tar.gz)" archive, plus each package its `package.json` names by a GitHub URL (same file name), on an internal server or disk and set `gbrain.installSource` to the archive (Settings → Network). bun then needs no GitHub.
3. Put the Ollama archive on an internal web server and set `ollama.releaseUrl`, or install Ollama by hand and set `paths.ollama`.
4. Pull the embedding model into that Ollama (`ollama pull embeddinggemma`) from a machine that can reach the library, or copy the `~/.ollama/models` folder.
5. Choose an internal LLM.
6. Run `gbrain-dock doctor` and follow the `fix` line of each failed item.
