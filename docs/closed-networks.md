# Closed and internal networks

GBrain-Dock downloads a few things on first setup and talks to an LLM afterwards. On a network with a proxy, TLS inspection, or no direct internet, set the values below in **Settings → Network** (or with `gbrain-dock config --set <key>=<value> --apply`). They apply to GBrain-Dock's own requests, to gbrain, and to the bun and Ollama processes it starts.

| Setting | Config key | Example |
|---|---|---|
| Proxy | `network.proxy` | `http://proxy.example.internal:8080` |
| No proxy | `network.noProxy` | `.example.internal,10.0.0.0/8` |
| Company CA file (PEM) | `paths.caFile` | `C:\certs\company-ca.pem`, `/etc/ssl/company-ca.pem` |
| Verify TLS | `network.verifyTls` | `true` (default) |
| npm registry mirror | `network.npmRegistry` | `https://npm.example.internal/` |
| Ollama download | `ollama.releaseUrl` | `https://files.example.internal/ollama/ollama-windows-amd64.zip` |

Loopback addresses (`127.0.0.1`, `localhost`) never go through the proxy.

## What is downloaded, and from where

| What | Default source | Mirror setting |
|---|---|---|
| bun runtime | `registry.npmjs.org` (the `bun` package) or GitHub releases | `network.npmRegistry` |
| gbrain and its packages | GitHub (`garrytan/gbrain`) and the npm registry | `network.npmRegistry` (GitHub must be reachable, or set `paths.gbrainCli` to an existing install) |
| Ollama | GitHub releases of `ollama/ollama` | `ollama.releaseUrl` |
| Embedding model | the Ollama model library | a remote Ollama (below), or pull the model into your Ollama by hand |
| GBrain-Dock updates | this repo's GitHub releases | `update.source` |

## TLS

Keep **Verify TLS** on and give the company CA file instead whenever you can. The CA is passed as `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` to everything GBrain-Dock starts.

Turning verification off (`network.verifyTls=false`) makes every HTTPS connection from GBrain-Dock, gbrain and bun accept any certificate. Use it only to get past a broken inspection proxy while you find the CA, and turn it back on afterwards.

## Internal LLM

See [providers.md](providers.md#company-internal-and-private-gateways). In short: **Custom OpenAI-compatible endpoint** or **Custom Google-compatible endpoint**, your gateway's base URL, model and key, then **Test connection**.

## Embeddings

gbrain needs an embedding model for search. The default is `ollama:embeddinggemma` (768 dimensions) on a local Ollama that GBrain-Dock installs and starts.

- **Local Ollama (default)**: `ollama.url` is `http://127.0.0.1:11434`. When GBrain-Dock installs Ollama it sets `paths.ollama` and `ollama.manage=true`, and then starts and watches `ollama serve` itself.
- **An Ollama you already run on this computer**: set `ollama.url` to it and leave `ollama.manage=false`.
- **A shared Ollama on another computer**: in **Settings → Network**, enter its address and tick *Ollama runs on another computer*, or run
  `gbrain-dock config --set ollama.url=http://ollama.lan:11434 --set ollama.remote=true --apply`.
  GBrain-Dock then never downloads or starts Ollama here and never copies models onto this computer. It only checks that the address answers and lists the embedding model. Pull the model on that server (`ollama pull embeddinggemma`), and start the server with `OLLAMA_HOST=0.0.0.0` so other computers can reach it.

Remote Ollama servers behind a token and OpenAI-compatible embeddings endpoints are still open in [#3](https://github.com/Cassiiopeia/gbrain-dock/issues/3).

## A fully offline machine

1. Copy `gbrain-dock.exe` (or the dmg) to the machine.
2. Provide an npm mirror and set `network.npmRegistry`; GitHub must still be reachable for gbrain itself, or install gbrain on the machine by hand and set `paths.gbrainCli`.
3. Put the Ollama archive on an internal web server and set `ollama.releaseUrl`, or install Ollama by hand and set `paths.ollama`.
4. Pull the embedding model into that Ollama (`ollama pull embeddinggemma`) from a machine that can reach the library, or copy the `~/.ollama/models` folder.
5. Choose an internal LLM.
6. Run `gbrain-dock doctor` and follow the `fix` line of each failed item.
