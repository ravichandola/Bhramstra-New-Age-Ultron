#!/usr/bin/env bash
# Token-efficient schema & RPC lookup across supabase/migrations/*.sql.
# Usage:
#   bash .agents/skills/supabase-enterprise/scripts/schema-summary.sh              # compact full index
#   bash .agents/skills/supabase-enterprise/scripts/schema-summary.sh <keyword>    # filter tables/functions + file:line
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
MIG_DIR="${ROOT_DIR}/supabase/migrations"
PATTERN="${1:-}"

if [[ ! -d "$MIG_DIR" ]]; then
  echo "ERROR: Migrations directory not found: $MIG_DIR" >&2
  exit 1
fi

extract_summary() {
  awk '
    FNR == 1 {
      fname = FILENAME
      sub(/^.*\//, "", fname)
    }
    /^[[:space:]]*create[[:space:]]+(table|type|unique[[:space:]]+index)/ ||
    /^[[:space:]]*create[[:space:]]+(or[[:space:]]+replace[[:space:]]+)?function[[:space:]]+(public|private)\./ {
      line = $0
      gsub(/^[[:space:]]+/, "", line)
      sub(/[[:space:]]+(returns|as[[:space:]]+\$\$).*$/, "", line)
      printf "%s:%d: %s\n", fname, FNR, line
    }
  ' "$MIG_DIR"/*.sql
}

if [[ -n "$PATTERN" ]]; then
  extract_summary | grep -iF -- "$PATTERN" || echo "No schema/RPC objects matching '$PATTERN'."
else
  extract_summary
fi
