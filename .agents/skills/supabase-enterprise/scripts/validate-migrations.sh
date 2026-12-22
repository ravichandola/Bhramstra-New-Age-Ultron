#!/usr/bin/env bash
# Deterministic migration validator for Bhramastra (supabase/migrations/*.sql).
# Usage:
#   bash .agents/skills/supabase-enterprise/scripts/validate-migrations.sh [--with-tests] [--with-diff]
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
MIG_DIR="${ROOT_DIR}/supabase/migrations"
WITH_TESTS=false
WITH_DIFF=false

for arg in "$@"; do
  case "$arg" in
    --with-tests) WITH_TESTS=true ;;
    --with-diff) WITH_DIFF=true ;;
    *)
      echo "Unknown flag: $arg (use --with-tests or --with-diff)" >&2
      exit 2
      ;;
  esac
done

if [[ ! -d "$MIG_DIR" ]]; then
  echo "ERROR: Migrations directory not found: $MIG_DIR" >&2
  exit 1
fi

shopt -s nullglob
files=("$MIG_DIR"/*.sql)
shopt -u nullglob

if [[ ${#files[@]} -eq 0 ]]; then
  echo "ERROR: No migration files found in $MIG_DIR" >&2
  exit 1
fi

errors=0
warnings=0
prev_ts=""

echo "Validating ${#files[@]} migration files in supabase/migrations/..."

for file in "${files[@]}"; do
  base="$(basename "$file")"

  # 1. Timestamp naming & monotonic order
  if [[ ! "$base" =~ ^([0-9]{14})_[a-z0-9_]+\.sql$ ]]; then
    echo "ERROR [$base]: Filename must match <YYYYMMDDHHMMSS>_<snake_case>.sql"
    errors=$((errors + 1))
    continue
  fi
  ts="${BASH_REMATCH[1]}"
  if [[ -n "$prev_ts" && "$ts" < "$prev_ts" ]]; then
    echo "ERROR [$base]: Timestamp $ts is out of order (previous: $prev_ts)"
    errors=$((errors + 1))
  fi
  if [[ "$ts" == "$prev_ts" ]]; then
    echo "ERROR [$base]: Duplicate migration timestamp $ts"
    errors=$((errors + 1))
  fi
  prev_ts="$ts"

  # 2. Non-empty check
  if [[ ! -s "$file" ]]; then
    echo "ERROR [$base]: Migration file is empty"
    errors=$((errors + 1))
    continue
  fi

  # 3. High-risk / forbidden patterns (strip SQL line comments before matching)
  cleaned="$(sed -E 's/--.*$//' "$file")"

  if echo "$cleaned" | grep -qiE '\bdisable[[:space:]]+row[[:space:]]+level[[:space:]]+security\b'; then
    echo "ERROR [$base]: Contains DISABLE ROW LEVEL SECURITY (forbidden)"
    errors=$((errors + 1))
  fi

  if echo "$cleaned" | grep -qiE '\buser_metadata\b|\braw_user_meta_data\b'; then
    if echo "$cleaned" | grep -qiE 'policy|security[[:space:]]+definer|my_role|require_role'; then
      echo "WARN  [$base]: References user_metadata near authz/policy logic; verify it is never used for authorization"
      warnings=$((warnings + 1))
    fi
  fi

  if echo "$cleaned" | grep -qiE '\b(drop[[:space:]]+table|truncate[[:space:]]+table|drop[[:space:]]+column)\b'; then
    echo "WARN  [$base]: Contains destructive DDL (DROP TABLE / TRUNCATE / DROP COLUMN); ensure explicit approval & backup"
    warnings=$((warnings + 1))
  fi

  # 4. CREATE TABLE -> verify ENABLE ROW LEVEL SECURITY in same migration
  created_tables="$(echo "$cleaned" | grep -oiE 'create[[:space:]]+table[[:space:]]+(if[[:space:]]+not[[:space:]]+exists[[:space:]]+)?[a-z0-9_."]+' | awk '{print $NF}' | tr -d '"' || true)"
  for tbl in $created_tables; do
    short_tbl="${tbl##*.}"
    if ! echo "$cleaned" | grep -qiE "alter[[:space:]]+table[[:space:]]+(if[[:space:]]+exists[[:space:]]+)?([a-z0-9_]+\.)?${short_tbl}[[:space:]]+enable[[:space:]]+row[[:space:]]+level[[:space:]]+security"; then
      echo "WARN  [$base]: Table '$tbl' created without ENABLE ROW LEVEL SECURITY in the same migration"
      warnings=$((warnings + 1))
    fi
  done

  # 5. SECURITY DEFINER -> verify SET search_path
  if echo "$cleaned" | grep -qiE 'security[[:space:]]+definer'; then
    definer_count="$(echo "$cleaned" | grep -oiE 'security[[:space:]]+definer' | wc -l | tr -d ' ')"
    sp_count="$(echo "$cleaned" | grep -oiE "set[[:space:]]+search_path[[:space:]]*=[[:space:]]*(''|\"\"|pg_catalog)" | wc -l | tr -d ' ')"
    if [[ "$sp_count" -lt "$definer_count" ]]; then
      echo "ERROR [$base]: Found $definer_count SECURITY DEFINER definition(s) but only $sp_count safe SET search_path clause(s)"
      errors=$((errors + 1))
    fi
  fi
done

echo "Static check complete: $errors error(s), $warnings warning(s)."

if [[ "$WITH_TESTS" == "true" ]]; then
  echo "Running PGlite database tests (vitest)..."
  (cd "$ROOT_DIR" && pnpm exec vitest run supabase/tests/)
fi

if [[ "$WITH_DIFF" == "true" ]]; then
  echo "Checking local Supabase schema drift (requires running Docker/Supabase)..."
  (cd "$ROOT_DIR" && supabase db diff --local)
fi

if [[ "$errors" -gt 0 ]]; then
  exit 1
fi
