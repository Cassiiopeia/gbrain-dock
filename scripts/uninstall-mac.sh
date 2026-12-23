#!/bin/sh
# Removes GBrain-Dock from this Mac, also after the app was dragged to the Trash (its own uninstall can then no longer run).
# Downloads the latest release disk image, checks its sha256 against the update feed, runs that copy's `gbrain-dock uninstall`:
# the plan is shown first, only what GBrain-Dock created is deleted, your own gbrain and AI tool entries stay.
#   curl -fsSL https://raw.githubusercontent.com/Cassiiopeia/gbrain-dock/main/scripts/uninstall-mac.sh | sh
set -eu

FEED="https://github.com/Cassiiopeia/gbrain-dock/releases/latest/download/latest.json"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/gbrain-dock-uninstall.XXXXXX")"
MOUNT="$WORK/mount"

cleanup() {
  hdiutil detach "$MOUNT" -quiet 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT INT TERM

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script is for macOS. On Windows use Settings > Apps > GBrain-Dock > Uninstall." >&2
  exit 1
fi

case "$(uname -m)" in
  arm64) PLATFORM="darwin-arm64" ;;
  *) PLATFORM="darwin-x64" ;;
esac

# A question is answered on the terminal even when the script itself comes through a pipe
ask() {
  printf '%s [y/N] ' "$1" > /dev/tty
  read -r answer < /dev/tty || answer=""
  case "$answer" in y | Y | yes | YES) return 0 ;; *) return 1 ;; esac
}

echo "Fetching the update feed..."
curl -fsSL "$FEED" -o "$WORK/latest.json"
URL="$(plutil -extract "platforms.$PLATFORM.url" raw -o - "$WORK/latest.json")"
SHA256="$(plutil -extract "platforms.$PLATFORM.sha256" raw -o - "$WORK/latest.json")"

echo "Downloading $URL"
curl -fsSL "$URL" -o "$WORK/GBrain-Dock.dmg"
if [ "$(shasum -a 256 "$WORK/GBrain-Dock.dmg" | cut -d' ' -f1)" != "$SHA256" ]; then
  echo "The download does not match the sha256 of the update feed. Nothing was changed." >&2
  exit 1
fi

mkdir -p "$MOUNT"
hdiutil attach "$WORK/GBrain-Dock.dmg" -nobrowse -readonly -mountpoint "$MOUNT" -quiet
BIN="$MOUNT/GBrain-Dock.app/Contents/MacOS/gbrain-dock"

FLAGS=""
if ask "Also delete the data GBrain-Dock created (settings, and its own brain if it made one)?"; then
  FLAGS="--remove-data --remove-brain"
fi

echo
echo "What would happen:"
"$BIN" uninstall $FLAGS --text
echo

if ask "Remove GBrain-Dock as listed above?"; then
  "$BIN" uninstall --apply $FLAGS --text
else
  echo "Nothing was changed."
fi
