#!/usr/bin/env bash
# Run by the release workflow before it makes a version, a tag or a merge: CI on the release pull request ends later.
set -euo pipefail
commits="$(mktemp)"
git log --pretty=%s origin/main..HEAD > "$commits"
# The same rule the workflow raises the version by a moment later, so the entry carries the number that will come out
level="$(python3 .github/scripts/changelog_manager.py classify-bump --commits-file "$commits" | tail -n 1)"
bash scripts/check-whats-new.sh newer version.yml assets/ui/whats-new.json "$level"
