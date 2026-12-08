#!/usr/bin/env bash
# Build GBrain-Dock.app for one CPU and wrap it in a dmg. Runs on macOS only (hdiutil, codesign).
#   scripts/package-macos.sh <version> <arm64|x64>
# Output: dist/GBrain-Dock-<version>-macos-<arch>.dmg and its .sha256.
# The app is ad-hoc signed, not notarized: Gatekeeper asks once (see README, "macOS: first start").
set -euo pipefail

VERSION="${1:?version}"
ARCH="${2:?arm64 or x64}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
DISPLAY_NAME="$(bun -e 'import("./src/core/product.ts").then(m => console.log(m.DISPLAY_NAME))')"
CLI_NAME="$(bun -e 'import("./src/core/product.ts").then(m => console.log(m.CLI_NAME))')"
BUNDLE_ID="$(bun -e 'import("./src/core/product.ts").then(m => console.log(m.BUNDLE_ID))')"

WORK="$ROOT/dist/macos-$ARCH"
APP="$WORK/$DISPLAY_NAME.app"
DMG="$ROOT/dist/$DISPLAY_NAME-$VERSION-macos-$ARCH.dmg"
rm -rf "$WORK" "$DMG"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

GBRAIN_DOCK_VERSION="$VERSION" GBRAIN_DOCK_TARGET="bun-darwin-$ARCH" GBRAIN_DOCK_OUTFILE="$APP/Contents/MacOS/$CLI_NAME" \
  bun "$ROOT/scripts/build.ts"
rm -f "$APP/Contents/MacOS/$CLI_NAME.sha256"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$DISPLAY_NAME</string>
  <key>CFBundleDisplayName</key><string>$DISPLAY_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>$CLI_NAME</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Ad-hoc signature over the whole bundle (Apple Silicon refuses unsigned code; this is not a Developer ID signature).
codesign --force --deep --sign - "$APP"
codesign --verify --verbose=2 "$APP"

STAGE="$WORK/dmg"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
# hdiutil sizes the image from the folder and sometimes guesses too small ("No space left on device"):
# give it the folder size plus 20% and 16 MB of headroom.
STAGE_MB=$(du -sm "$STAGE" | cut -f1)
hdiutil create -volname "$DISPLAY_NAME" -srcfolder "$STAGE" -size "$((STAGE_MB * 12 / 10 + 16))m" -ov -format UDZO "$DMG"
(cd "$ROOT/dist" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256")

# Smoke test: the bundled binary starts and reports the version (an x64 build on an Apple Silicon runner needs Rosetta).
HOST="$(uname -m)"
if { [ "$ARCH" = "arm64" ] && [ "$HOST" = "arm64" ]; } || { [ "$ARCH" = "x64" ] && [ "$HOST" = "x86_64" ]; }; then
  "$APP/Contents/MacOS/$CLI_NAME" version
elif arch -x86_64 /usr/bin/true 2>/dev/null; then
  arch -x86_64 "$APP/Contents/MacOS/$CLI_NAME" version
else
  echo "smoke test skipped: cannot run $ARCH code on $HOST here"
fi
echo "built $DMG"
