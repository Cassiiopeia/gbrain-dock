# Security policy

## Supported versions

Only the latest release gets fixes.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private reporting instead:
**Security → Report a vulnerability** on https://github.com/Cassiiopeia/gbrain-dock/security/advisories/new

Include what you found, how to reproduce it, and which version and OS you used. You should get an answer within 7 days.

If that page does not open for you, open a public issue that says only "I need a private security contact" and contains no details; a maintainer will arrange a private channel.

## What GBrain-Dock promises

- The gbrain server, the engine API and the management page listen on `127.0.0.1` only. The page's API needs a per-install token and a loopback `Origin`.
- API keys and tokens are stored with Windows DPAPI, the macOS Keychain, or a file readable only by you. They are never printed, logged, or passed on a command line.
- TLS verification is on by default. Turning it off is an explicit setting and applies only to GBrain-Dock and the processes it starts.
- Release binaries are built by GitHub Actions from the tagged commit, and each one ships with a `.sha256` file. The macOS dmgs are signed with a Developer ID certificate and notarized by Apple. The Windows exe is not code-signed ([#12](https://github.com/Cassiiopeia/gbrain-dock/issues/12)).

Vulnerabilities in gbrain itself belong to https://github.com/garrytan/gbrain.
