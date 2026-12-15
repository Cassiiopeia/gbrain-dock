#!/usr/bin/env bash
# dmg 를 Apple 공증(notarization)에 제출하고 staple 한 뒤 검증한다: 제출 > 대기 > staple > 검증 > sha256 갱신. macOS 전용.
#   scripts/notarize-macos.sh <dmg>
#   APPLE_NOTARY_KEY_P8_BASE64, APPLE_NOTARY_KEY_ID, APPLE_NOTARY_ISSUER_ID 환경변수 필요
set -euo pipefail

DMG="${1:?dmg path}"
KEY_FILE="$(mktemp "${RUNNER_TEMP:-/tmp}/notary-key.XXXXXX")"
trap 'rm -f "$KEY_FILE"' EXIT
printf '%s' "$APPLE_NOTARY_KEY_P8_BASE64" | base64 --decode > "$KEY_FILE"

LOG="$(mktemp)"
if ! xcrun notarytool submit "$DMG" --key "$KEY_FILE" --key-id "$APPLE_NOTARY_KEY_ID" --issuer "$APPLE_NOTARY_ISSUER_ID" --wait --timeout 30m | tee "$LOG"; then
  echo "::error::notarization submit failed"; exit 1
fi
if ! grep -q "status: Accepted" "$LOG"; then
  SUBMISSION_ID="$(sed -n 's/^ *id: //p' "$LOG" | head -n1)"
  xcrun notarytool log "$SUBMISSION_ID" --key "$KEY_FILE" --key-id "$APPLE_NOTARY_KEY_ID" --issuer "$APPLE_NOTARY_ISSUER_ID" || true
  echo "::error::notarization was not accepted"; exit 1
fi

xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"
# staple 이 dmg 를 바꾸므로 체크섬을 다시 만든다
(cd "$(dirname "$DMG")" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256")
echo "notarized and stapled $(basename "$DMG")"
