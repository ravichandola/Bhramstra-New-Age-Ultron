# PostgreSQL 17 Standards

## Data Types
- **Timestamps**: Always `timestamptz` (UTC-stored, timezone-aware). Never `timestamp` (without time zone). Use `clock_timestamp()` when exact statement-level monotonicity inside a transaction matters (e.g., audit events), `now()` for consistent transaction time.
- **Strings**: Use `text` with `CHECK (char_length(btrim(col)) between 1 and N)` rather than `varchar(N)` (PG handles `text` identically without painful `ALTER TYPE` lock rewrites when length limits change).
- **Enums vs. `text + CHECK`**:
  - Use `CREATE TYPE ... AS ENUM` only for very stable core types (`public.workspace_role`).
  - Prefer `text not null check (col in (...))` for evolving lists (`action`, `state`, `kind`) because `ALTER TABLE DROP CONSTRAINT / ADD CONSTRAINT` is easier to evolve and roll back than `ALTER TYPE ... ADD VALUE` / value removal.
- **Numbers & Money**: `integer` / `bigint` (never `smallint` unless proven space-critical, though `smallint` is fine for tiny bounded config like `0..2`), `numeric(p, s)` for exact decimals—never `float4`/`float8` for exact counts or currency.
- **Binary / Hashes**: `text` (hex/base64url) or `bytea`. Never store plaintext API tokens or secrets—store SHA-256 hashes + short non-secret prefix if display is needed.

## Constraints & Integrity
- Enforce invariants in the database, not only in TypeScript: `NOT NULL`, `UNIQUE`, `FOREIGN KEY`, `CHECK`.
- Trim & normalize emails/slugs at the DB boundary: `check (email = lower(btrim(email)) and email like '%_@_%')`.
- Use exclusion constraints (`EXCLUDE USING gist`) only when preventing overlapping time/range schedules is genuinely needed.

## Transactions, Concurrency, and Deadlock Prevention
- **Atomic RPCs**: Multi-step state changes (insert row + log activity + update parent `head_revision`) belong inside one PL/pgSQL function (runs in a single transaction).
- **Row Locking**: Use `SELECT ... FOR UPDATE` when checking-then-updating counters, quotas, or state transitions (`review_test_case`, `security_evidence_hold`).
- **Deadlock Prevention**: Always acquire locks on multi-row/multi-table updates in a consistent deterministic order (e.g., workspace -> parent -> child, or `ORDER BY id`). Keep transactions short—never perform HTTP calls or external I/O inside a DB transaction.
- **Optimistic Concurrency**: For collaborative edits (`save_test_case_draft`, `submit_web_test_case`), require `p_expected_revision` and reject stale updates (`head_revision <> p_expected_revision`).

## Idempotency & Pagination
- **Idempotency**: For async job dispatches, webhooks, and client outbox retries, require a client-supplied `idempotency_key` with `UNIQUE (workspace_id, actor_id, idempotency_key)` and handle `ON CONFLICT DO NOTHING / DO UPDATE` safely.
- **Pagination**: Prefer **keyset (cursor) pagination** (`WHERE (created_at, id) < ($cursor_ts, $cursor_id) ORDER BY created_at DESC, id DESC LIMIT $n`) over `OFFSET` for large tables (`activity_log`, `api_history`, `security_audit_events`). Always enforce a server-side maximum `LIMIT` (`least(greatest(p_limit, 1), 100)`). Note `supabase/config.jsonc` caps PostgREST `max_rows = 1000`.

## Database Functions & Triggers
- Avoid business-logic triggers that hide side effects across unrelated tables. Acceptable trigger uses in Bhramastra:
  1. `updated_at` / `updated_by` stamping (`private.shared_row_write()`, `private.touch_updated_at()`).
  2. Immutability guards (`private.api_revision_immutable()`).
  3. Automatic profile creation on `auth.users` insert (`private.profile_from_user()`).
  4. Storage cleanup queueing on delete (`private.trash_files()`).
- Every `SECURITY DEFINER` function **must** include `SET search_path = ''` and fully qualify all object names (`public.table`, `private.fn`).
- Validate and sanitize SQL inputs; never construct dynamic SQL with `EXECUTE ... || user_input`. Use `format('%I', ...)` for identifiers and `USING` parameters for values.
