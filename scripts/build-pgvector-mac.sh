#!/usr/bin/env bash
# Build pgvector for Dock's own PostgreSQL on macOS (universal) against the exact PostgreSQL build Dock downloads.
#   scripts/build-pgvector-mac.sh <output folder>
# Output: vector.dylib, vector.control, vector--<version>.sql, pgvector-LICENSE.txt. Signing is the caller's step.
# PGVECTOR_POSTGRES_ZIP=<file> uses a zip already downloaded (its SHA-256 is checked all the same).
set -euo pipefail

OUT="${1:?output folder}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGVECTOR_TAG=v1.0.0
PGVECTOR_COMMIT=5ffa949c3f286ec8fe3b37ec4c17dd24d2522afc

value() { bun -e "import('$ROOT/src/$1').then(m => console.log($2))"; }
URL="$(value core/endpoints.ts m.PRIVATE_POSTGRES_URL)"
SHA="$(value database/private-server-release.ts m.POSTGRES.zipSha256)"

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

ZIP="${PGVECTOR_POSTGRES_ZIP:-}"
if [ -z "$ZIP" ]; then ZIP="$WORK/postgres.zip"; curl --fail --location --retry 3 --silent --show-error --output "$ZIP" "$URL"; fi
echo "$SHA  $ZIP" | shasum -a 256 --check --status || { echo "PostgreSQL zip does not match the pinned SHA-256" >&2; exit 1; }
# Headers, pg_config, and the postgres program the library is linked against
unzip -q "$ZIP" 'pgsql/include/*' 'pgsql/bin/pg_config' 'pgsql/bin/postgres' 'pgsql/lib/*' -d "$WORK"

git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$PGVECTOR_TAG" https://github.com/pgvector/pgvector.git "$WORK/pgvector"
test "$(git -C "$WORK/pgvector" rev-parse HEAD)" = "$PGVECTOR_COMMIT" || { echo "pgvector $PGVECTOR_TAG is not the pinned commit" >&2; exit 1; }
# No -march=native: the runner's CPU is not the person's
make -C "$WORK/pgvector" PG_CONFIG="$WORK/pgsql/bin/pg_config" OPTFLAGS="" \
  PG_CFLAGS="-arch arm64 -arch x86_64 -mmacosx-version-min=12.0" PG_LDFLAGS="-arch arm64 -arch x86_64 -mmacosx-version-min=12.0" >/dev/null

VERSION="${PGVECTOR_TAG#v}"
cp "$WORK/pgvector/vector.dylib" "$WORK/pgvector/vector.control" "$OUT/"
cp "$WORK/pgvector/sql/vector--$VERSION.sql" "$OUT/" 2>/dev/null || cp "$WORK/pgvector/sql/vector.sql" "$OUT/vector--$VERSION.sql"
cp "$WORK/pgvector/LICENSE" "$OUT/pgvector-LICENSE.txt"
test "$(lipo -archs "$OUT/vector.dylib")" = "x86_64 arm64" || { echo "vector.dylib is not universal" >&2; exit 1; }
echo "pgvector $VERSION built in $OUT"
