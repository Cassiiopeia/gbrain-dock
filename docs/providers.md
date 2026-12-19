# LLM providers

> You never have to edit `config.json` or type these commands yourself: change settings on the Settings screen, or ask your AI agent, which runs the command for you. The commands are listed for agents and scripts. Enter keys and tokens on the screen, not in a chat.

GBrain-Dock asks for one LLM during setup and can change it later in **Settings → LLM**. The choice is used in two places:

- **gbrain** gets it as its chat and query-expansion model (`gbrain init --chat-model … --expansion-model …`), with the base URL in `provider_base_urls.*` and the key in the provider's environment variable when gbrain runs.
- **GBrain-Dock** uses it to summarize captured AI-tool sessions into worklog pages.

Embeddings are separate: by default a local Ollama runs `embeddinggemma` (768 dimensions). See [closed-networks.md](closed-networks.md#embeddings) for the options.

Setup is the same for every provider: pick it, paste the key (OpenAI is the first choice and the default), pick a model from the list the provider returns for that key, and press **Test connection**.

Every form has **Test connection**. It sends one short prompt with the values in the form (a typed key, or the stored one), and reports the answer, the model and the time. Nothing is saved until you press **Save**.

## Commercial providers

| Provider | Base URL (default) | Key variable for gbrain | Example model |
|---|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `OPENAI_API_KEY` | `gpt-4o-mini` |
| Anthropic | `https://api.anthropic.com` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `GOOGLE_GENERATIVE_AI_API_KEY` | `gemini-2.5-flash` |
| claude CLI | none (runs `claude -p`) | none | `claude-haiku-5-5` |

- Keys come from each provider's console. Paste the key; it is stored with Windows DPAPI, the macOS Keychain, or (elsewhere) a file readable only by you.
- The stored key is shown masked. The eye button reveals it on your screen only; the copy button copies it.
- Leave **Base URL** empty to use the default. Fill it only for a regional endpoint or a gateway.
- claude CLI: see [claude-cli.md](claude-cli.md).

## Company-internal and private gateways

| Provider | Use it for | Base URL |
|---|---|---|
| Custom OpenAI-compatible endpoint | vLLM, LiteLLM, Ollama's `/v1`, Azure OpenAI behind a proxy, most in-house gateways | required, ends in `/v1` as a rule |
| Custom Google-compatible endpoint | gateways that expose the Gemini `generateContent` API | required |

Example, an in-house vLLM gateway:

```text
Provider   Custom OpenAI-compatible endpoint
Base URL   https://llm.example.internal/v1
Model      company/model-a
API key    (issued by your gateway; leave empty if it needs none)
```

The test calls `POST <base URL>/chat/completions` with `Authorization: Bearer <key>`. If it fails:

| Message | Meaning |
|---|---|
| `ECONNREFUSED`, `ENOTFOUND` | wrong host, or the network needs a proxy (Settings → Network) |
| `unable to get local issuer certificate` | your network re-signs TLS: add the company CA file |
| HTTP 401 / 403 | the key is wrong or lacks access to the model |
| HTTP 404 | the base URL is missing `/v1`, or the model name is wrong |

The same values can be set from the command line:

```sh
gbrain-dock config --set ai.provider=openai-compatible --apply
gbrain-dock config --set ai.baseUrl=https://llm.example.internal/v1 --apply
gbrain-dock config --set ai.model=company/model-a --apply
gbrain-dock secret set api-key --stdin --apply < key.txt   # then delete key.txt
```

[`examples/presets/internal-gateway.json`](https://github.com/Cassiiopeia/gbrain-dock/blob/main/examples/presets/internal-gateway.json) is a complete config fragment for this case.

## Local: Ollama

Choose **Ollama** to run the chat model locally too. For a shared Ollama on another computer, set `ollama.url` and `ollama.remote=true` (see [closed-networks.md](closed-networks.md#embeddings)). The base URL is your Ollama (`http://127.0.0.1:11434` by default) and the model is any model you have pulled, for example `llama3.2`. No key is needed.
