#!/usr/bin/env bash
# Build GBrain-Dock.app for one CPU and wrap it in a dmg. Runs on macOS only (hdiutil, codesign).
#   scripts/package-macos.sh <version> <arm64|x64>
# Output: dist/GBrain-Dock-<version>-macos-<arch>.dmg and its .sha256.
# MACOS_SIGN_IDENTITY set (release CI with the Developer ID secrets): hardened-runtime Developer ID signature; with the APPLE_NOTARY_* variables
# the app is notarized and stapled before the dmg is built, and the dmg is notarized afterwards with scripts/notarize-macos.sh. Not set: ad-hoc signature, Gatekeeper asks once (see README, "macOS: first start").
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

# pgvector for Dock's own PostgreSQL: built here so it is signed and notarized with the app (universal, both CPUs)
PGVECTOR="$APP/Contents/Resources/postgres"
bash "$ROOT/scripts/build-pgvector-mac.sh" "$PGVECTOR"

# App icon: the brand PNG at every iconset size, folded into AppIcon.icns (iconutil ships with macOS).
ICONSET="$WORK/AppIcon.iconset"
mkdir -p "$ICONSET"
bun -e '
import { MAC } from "./scripts/mac-icons.ts";
import { writeFileSync } from "node:fs";
for (const size of [16, 32, 64, 128, 256, 512, 1024]) writeFileSync(`'"$ICONSET"'/size-${size}.png`, Buffer.from(MAC[size], "base64"));
'
cp "$ICONSET/size-16.png" "$ICONSET/icon_16x16.png"
cp "$ICONSET/size-32.png" "$ICONSET/icon_16x16@2x.png"
cp "$ICONSET/size-32.png" "$ICONSET/icon_32x32.png"
cp "$ICONSET/size-64.png" "$ICONSET/icon_32x32@2x.png"
cp "$ICONSET/size-128.png" "$ICONSET/icon_128x128.png"
cp "$ICONSET/size-256.png" "$ICONSET/icon_128x128@2x.png"
cp "$ICONSET/size-256.png" "$ICONSET/icon_256x256.png"
cp "$ICONSET/size-512.png" "$ICONSET/icon_256x256@2x.png"
cp "$ICONSET/size-512.png" "$ICONSET/icon_512x512.png"
cp "$ICONSET/size-1024.png" "$ICONSET/icon_512x512@2x.png"
rm -f "$ICONSET"/size-*.png
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"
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
  <key>CFBundleIconFile</key><string>AppIcon</string>
</dict>
</plist>
PLIST

# 메뉴 막대는 앱과 같은 아키텍처로 빌드하여 별도 런타임 설치를 피한다.
CPU="$ARCH"
if [ "$CPU" = x64 ]; then CPU=x86_64; fi
xcrun swiftc -O -target "$CPU-apple-macosx12.0" scripts/menu-bar.swift -o "$APP/Contents/MacOS/DockMenu"

# 서명: 안쪽 실행 파일 먼저, 번들 마지막 (--deep 은 쓰지 않음)
SIGN_IDENTITY="${MACOS_SIGN_IDENTITY:-}"
if [ -n "$SIGN_IDENTITY" ]; then
  ENTITLEMENTS="$ROOT/scripts/macos-entitlements.plist"
  # A library the database loads: its own signature, no entitlements
  codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$PGVECTOR/vector.dylib"
  for TARGET in "$APP/Contents/MacOS/DockMenu" "$APP/Contents/MacOS/$CLI_NAME" "$APP"; do
    codesign --force --options runtime --timestamp --entitlements "$ENTITLEMENTS" --sign "$SIGN_IDENTITY" "$TARGET"
  done
  codesign --verify --strict --deep --verbose=2 "$APP"
else
  # Apple Silicon refuses unsigned code; ad-hoc is not a Developer ID signature
  codesign --force --sign - "$PGVECTOR/vector.dylib"
  codesign --force --deep --sign - "$APP"
  codesign --verify --verbose=2 "$APP"
fi

# 앱 안쪽에도 공증 티켓을 붙인다 (dmg 밖으로 꺼낸 앱이 오프라인에서도 열리도록). 실패해도 dmg 공증으로 배포는 계속된다.
if [ -n "$SIGN_IDENTITY" ] && [ -n "${APPLE_NOTARY_KEY_ID:-}" ]; then
  bash "$ROOT/scripts/notarize-macos.sh" "$APP" || echo "::warning::the app itself was not notarized; the dmg notarization still covers it"
  codesign --verify --strict --deep --verbose=2 "$APP"
fi

STAGE="$WORK/dmg"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/"
cp "$APP/Contents/Resources/AppIcon.icns" "$STAGE/.VolumeIcon.icns"

ln -s /Applications "$STAGE/Applications"
# hdiutil sizes the image from the folder and sometimes guesses too small ("No space left on device"):
# give it the folder size plus 20% and 16 MB of headroom.
STAGE_MB=$(du -sm "$STAGE" | cut -f1)
hdiutil create -volname "$DISPLAY_NAME" -srcfolder "$STAGE" -size "$((STAGE_MB * 12 / 10 + 16))m" -ov -format UDRW "$WORK/volume.dmg"
# 원본 폴더의 Finder 속성은 볼륨 루트에 복사되지 않으므로 압축 전 직접 설정한다.
MOUNT="$WORK/mount"
mkdir -p "$MOUNT"
hdiutil attach -nobrowse -mountpoint "$MOUNT" "$WORK/volume.dmg"
trap 'hdiutil detach "$MOUNT" || true' EXIT
SetFile -a C "$MOUNT"
# The runner's indexer can still hold the new volume ("Resource busy"): try again before giving up.
for attempt in 1 2 3 4; do
  hdiutil detach "$MOUNT" && break
  sleep $((attempt * 5))
done
[ ! -e "$MOUNT/Applications" ] || hdiutil detach -force "$MOUNT"
trap - EXIT
hdiutil convert "$WORK/volume.dmg" -format UDZO -o "$DMG"
rm -f "$WORK/volume.dmg"
if [ -n "$SIGN_IDENTITY" ]; then codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG"; fi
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
