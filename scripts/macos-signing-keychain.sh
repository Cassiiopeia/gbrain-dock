#!/usr/bin/env bash
# Developer ID 인증서(.p12)를 임시 키체인에 넣고 서명 이름(identity)을 GITHUB_OUTPUT 에 쓴다. macOS 러너 전용.
#   MACOS_DEVELOPER_ID_P12_BASE64, MACOS_DEVELOPER_ID_P12_PASSWORD 환경변수가 비어 있으면 서명 없이 통과 (포크 빌드)
set -euo pipefail

if [ -z "${MACOS_DEVELOPER_ID_P12_BASE64:-}" ] || [ -z "${MACOS_DEVELOPER_ID_P12_PASSWORD:-}" ]; then
  echo "::notice::Developer ID secrets are not set: the app stays ad-hoc signed and is not notarized"
  echo "is_signing_enabled=false" >> "$GITHUB_OUTPUT"
  exit 0
fi

KEYCHAIN="${RUNNER_TEMP:?}/gbrain-dock-signing.keychain-db"
KEYCHAIN_PASSWORD="$(uuidgen)"
echo "::add-mask::$KEYCHAIN_PASSWORD"
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 21600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
P12="$RUNNER_TEMP/developer-id.p12"
printf '%s' "$MACOS_DEVELOPER_ID_P12_BASE64" | base64 --decode > "$P12"
security import "$P12" -k "$KEYCHAIN" -P "$MACOS_DEVELOPER_ID_P12_PASSWORD" -T /usr/bin/codesign
rm -f "$P12"
# 키 접근 확인 창 없이 codesign 이 개인키를 쓰도록 허용
security set-key-partition-list -S apple-tool:,apple: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
security list-keychains -d user -s "$KEYCHAIN" $(security list-keychains -d user | tr -d '"')

IDENTITY="$(security find-identity -v -p codesigning "$KEYCHAIN" | sed -n 's/.*"\(Developer ID Application:.*\)"/\1/p' | head -n1)"
if [ -z "$IDENTITY" ]; then echo "::error::no Developer ID Application identity in the imported certificate"; exit 1; fi
echo "is_signing_enabled=true" >> "$GITHUB_OUTPUT"
echo "identity=$IDENTITY" >> "$GITHUB_OUTPUT"
echo "signing identity ready"
