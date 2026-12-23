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

# The list output exists from 0.34.1. An older program prints JSON, turned into the same list here.
read_plan() { plutil -extract "$1" raw -o - "$WORK/plan.json" 2>/dev/null; }
print_list() { # $1: title, $2: path of an array, $3: field of each entry ("" for plain strings)
  index=0
  while entry="$(read_plan "$2.$index${3:+.$3}")"; do
    [ "$index" -eq 0 ] && echo "$1"
    where=""
    [ -n "$3" ] && where="$(read_plan "$2.$index.path" || true)"
    case "$where" in "" | "(null)" | "<null>") echo "  - $entry" ;; *) echo "  - $entry: $where" ;; esac
    index=$((index + 1))
  done
  [ "$index" -eq 0 ] || echo
}
uninstall() {
  if "$BIN" help 2>/dev/null | grep -q -- '--text'; then
    "$BIN" uninstall "$@" --text
    return
  fi
  if ! "$BIN" uninstall "$@" >"$WORK/plan.json"; then
    cat "$WORK/plan.json"
    return 1
  fi
  if [ "$(read_plan code)" = plan ]; then title="Will be deleted:"; else title="Deleted:"; fi
  print_list "$title" data.plan.deletes label
  print_list "Kept:" data.keeps ""
  if [ "$(read_plan data.plan.backup.isNeeded)" = true ]; then
    echo "Your data is copied to $(read_plan data.plan.backup.dir) first."
  fi
  print_list "Could not remove:" data.problems ""
}

echo
echo "What would happen:"
uninstall $FLAGS
echo

if ask "Remove GBrain-Dock as listed above?"; then
  uninstall --apply $FLAGS
else
  echo "Nothing was changed."
fi
