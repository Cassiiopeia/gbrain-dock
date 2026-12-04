# Presets

Config fragments for common setups. Each one only shows the keys that matter for its case; everything else keeps its default.

| File | For |
|---|---|
| [internal-gateway.json](internal-gateway.json) | a company-internal OpenAI-compatible LLM gateway behind a proxy with its own CA and npm mirror |

Does a preset load directly? Not yet: copy the values into `~/.gbrain-dock/config.json` (keep the JSON valid) or set them one by one with `gbrain-dock config --set <key>=<value> --apply`. Never put keys in a preset; store them with `gbrain-dock secret set api-key --stdin --apply`.
