#!/usr/bin/env bash
# dmg 또는 .app 을 Apple 공증(notarization)에 제출하고 staple 한 뒤 검증한다: 제출 > 대기 > staple > 검증 > sha256 갱신(dmg만). macOS 전용.
#   scripts/notarize-macos.sh <dmg|app>   (.app 은 zip 으로 묶어 제출, 티켓은 .app 안에 붙인다)
#   APPLE_NOTARY_KEY_P8_BASE64, APPLE_NOTARY_KEY_ID, APPLE_NOTARY_ISSUER_ID 환경변수 필요
set -euo pipefail

TARGET="${1:?dmg or app path}"
KEY_FILE="$(mktemp "${RUNNER_TEMP:-/tmp}/notary-key.XXXXXX")"
SUBMIT_FILE="$TARGET"
ZIP_DIR=""
trap 'rm -f "$KEY_FILE"; [ -z "$ZIP_DIR" ] || rm -rf "$ZIP_DIR"' EXIT
# 공증 서버는 .app 폴더를 직접 받지 않는다: zip 으로 묶어 제출
if [ -d "$TARGET" ]; then
  ZIP_DIR="$(mktemp -d "${RUNNER_TEMP:-/tmp}/notary-app.XXXXXX")"
  SUBMIT_FILE="$ZIP_DIR/$(basename "$TARGET").zip"
  ditto -c -k --keepParent "$TARGET" "$SUBMIT_FILE"
fi
printf '%s' "$APPLE_NOTARY_KEY_P8_BASE64" | base64 --decode > "$KEY_FILE"

LOG="$(mktemp)"
if ! xcrun notarytool submit "$SUBMIT_FILE" --key "$KEY_FILE" --key-id "$APPLE_NOTARY_KEY_ID" --issuer "$APPLE_NOTARY_ISSUER_ID" --wait --timeout 30m | tee "$LOG"; then
  echo "::error::notarization submit failed"; exit 1
fi
if ! grep -q "status: Accepted" "$LOG"; then
  SUBMISSION_ID="$(sed -n 's/^ *id: //p' "$LOG" | head -n1)"
  xcrun notarytool log "$SUBMISSION_ID" --key "$KEY_FILE" --key-id "$APPLE_NOTARY_KEY_ID" --issuer "$APPLE_NOTARY_ISSUER_ID" || true
  echo "::error::notarization was not accepted"; exit 1
fi

xcrun stapler staple "$TARGET"
xcrun stapler validate "$TARGET"
# staple 이 dmg 를 바꾸므로 체크섬을 다시 만든다 (.app 은 체크섬 파일이 없다)
if [ -f "$TARGET" ]; then (cd "$(dirname "$TARGET")" && shasum -a 256 "$(basename "$TARGET")" > "$(basename "$TARGET").sha256"); fi
echo "notarized and stapled $(basename "$TARGET")"
