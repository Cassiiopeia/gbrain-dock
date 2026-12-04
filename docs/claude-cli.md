# Using the claude CLI (`claude -p`)

If you already use [Claude Code](https://docs.claude.com/en/docs/claude-code), GBrain-Dock can use it as the LLM instead of an API key.

## Set up

1. Install Claude Code and log in once: run `claude` in a terminal and follow the login.
2. In GBrain-Dock choose **Claude Code CLI (claude -p, no key)**.
3. Model: an alias such as `haiku` or a full model id such as `claude-haiku-5-5`.
4. Path to claude: leave empty if `claude` is on `PATH`; otherwise the full path, for example `%APPDATA%\npm\claude.cmd` on Windows or `/opt/homebrew/bin/claude` on macOS.
5. Press **Test connection**. A "Not logged in" answer means step 1 is missing for this user account.

## What runs

- Worklog summaries: GBrain-Dock runs `claude --print --output-format json --model <model>` (the long form of `claude -p`) with no tools and no MCP servers, sends the prompt on stdin and reads the `result` field. API-key variables are removed from its environment so it uses its own login.
- gbrain: the model is written as `claude-cli:<model>` and `GBRAIN_CLAUDE_CLI_BIN` points gbrain at the same binary.

## Notes

- Usage counts against the plan or account `claude` is logged in with.
- `claude -p` starts a process per call, so it is slower than an HTTP API. That is fine for summaries, which run in the background.
- On closed networks, `claude` needs its own network settings (for example `HTTPS_PROXY`); GBrain-Dock passes its proxy settings to the processes it starts.
