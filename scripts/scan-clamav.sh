#!/usr/bin/env bash
# ClamAV 검사: 서명 갱신 > 파일별 검사 > 결과 보고. Ubuntu 러너 전용 (clamav 패키지 필요).
#   scripts/scan-clamav.sh <directory> <report.txt> [--eicar-test]
# 보고 줄 형식: clamav|<파일>|clean|detected|not_checked|<위협 이름 또는 사유>
# 위협이 하나라도 있으면 종료 코드 1. 검사하지 못한 파일은 not_checked 로 적는다.
set -uo pipefail

DIRECTORY="${1:?directory}"
REPORT="${2:?report path}"
INCLUDE_EICAR_TEST="${3:-}"
: > "$REPORT"

record() { echo "clamav|$1|$2|$3" | tee -a "$REPORT"; }

SCAN_DIRECTORY="$(mktemp -d)"
for file in "$DIRECTORY"/*.exe "$DIRECTORY"/*.msi "$DIRECTORY"/*.dmg; do [ -f "$file" ] && cp "$file" "$SCAN_DIRECTORY"/ || true; done
# EICAR 시험 문자열 (해가 없는 표준 시험 파일, 런타임에만 생성)
if [ "$INCLUDE_EICAR_TEST" = "--eicar-test" ]; then
  printf '%s%s' 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' > "$SCAN_DIRECTORY/eicar-test.com"
fi

# 서명 갱신 (실패하면 오래된 서명으로 clean 이라 말하지 않도록 not_checked 처리)
IS_SCANNER_READY=true
NOT_READY_REASON=""
sudo systemctl stop clamav-freshclam 2>/dev/null || true
if ! sudo freshclam --quiet; then IS_SCANNER_READY=false; NOT_READY_REASON="freshclam signature update failed"; fi
clamscan --version

HAS_DETECTION=false
for FILE in "$SCAN_DIRECTORY"/*; do
  [ -e "$FILE" ] || continue
  NAME="$(basename "$FILE")"
  if [ "$IS_SCANNER_READY" != true ]; then record "$NAME" not_checked "$NOT_READY_REASON"; continue; fi
  # 기본 파일 크기 상한(100MB)이 exe(약 120MB)보다 작아 조용히 건너뛰므로 상한을 올린다
  OUTPUT="$(clamscan --max-filesize=2000M --max-scansize=4000M --max-files=100000 --max-recursion=30 "$FILE" 2>&1)"
  EXIT_CODE=$?
  SCANNED="$(printf '%s\n' "$OUTPUT" | sed -n 's/^Scanned files: *//p')"
  if [ "$EXIT_CODE" -eq 1 ]; then
    HAS_DETECTION=true
    record "$NAME" detected "$(printf '%s\n' "$OUTPUT" | sed -n "s|^.*: \(.*\) FOUND\$|\1|p" | head -n1)"
  elif [ "$EXIT_CODE" -eq 0 ] && [ "${SCANNED:-0}" -ge 1 ]; then
    record "$NAME" clean "scanned files: $SCANNED"
  else
    record "$NAME" not_checked "clamscan exit $EXIT_CODE, scanned files: ${SCANNED:-0}"
  fi
done
rm -rf "$SCAN_DIRECTORY"
if [ "$HAS_DETECTION" = true ]; then exit 1; fi
exit 0
