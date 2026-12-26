#!/usr/bin/env bash
# Run by the release workflow before it makes a version, a tag or a merge: CI on the release pull request ends later.
set -euo pipefail
bash scripts/check-whats-new.sh newer version.yml assets/ui/whats-new.json
