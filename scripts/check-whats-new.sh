#!/usr/bin/env bash
# A release must not go out without its "what is new" entry (#775). The top entry of whats-new.json is compared with
# the version in version.yml:
#   same   the version being published has its entry (release.yml)
#   newer  a pull request into main carries an entry for the version the merge will make (ci.yml)
# Usage: scripts/check-whats-new.sh <same|newer> <version.yml> <whats-new.json>
set -euo pipefail
mode="$1"
version="$(grep -m1 -E '^version:' "$2" | sed -E 's/^version:[[:space:]]*"?([^"[:space:]]+)"?.*/\1/')"
top="$(grep -m1 '"version"' "$3" | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')"
if [ "$mode" = same ]; then
  [ "$top" = "$version" ] && exit 0
  echo "::error file=assets/ui/whats-new.json::no entry for $version: the newest entry is $top. Add the $version entry at the top."
  exit 1
fi
if [ "$top" != "$version" ] && [ "$(printf '%s\n%s\n' "$version" "$top" | sort -V | tail -1)" = "$top" ]; then exit 0; fi
echo "::error file=assets/ui/whats-new.json::no entry newer than $version (the newest entry is $top). Add the entry for the next version before releasing."
exit 1
