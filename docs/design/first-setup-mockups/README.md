# First setup mockups (#165)

Three pressable directions for the first setup. Made-up data only. Serve the repo root (`python3 -m http.server`) and open `docs/design/first-setup-mockups/index.html`.
Top bar: language, light/dark, motion/reduce motion, scenario (nothing installed / existing gbrain + chats), failing install, small window, reset. Progress is kept in `localStorage`, so reopening resumes at the same step.

- `a-emoji.html`: one step per screen, one emoji per step and state.
- `b-art.html`: side rail, repo line icons and line art (`art/`, from `docs/design/brand-candidates`).
- `c-plan.html`: one page with every choice preset, change only what you want.

Emoji: Twemoji graphics (c) Twitter, Inc and other contributors, CC-BY 4.0, https://github.com/jdecked/twemoji. Bundled as SVG in `emoji/` so they look the same on Windows and macOS.
