# Schema Design & Data Modeling

## Normalization & Denormalization
- **Default to 3NF**: Eliminate duplicate mutable attributes so updates cannot create partial inconsistencies.
- **Justified Denormalization Only**: Duplicate a value (e.g., `created_by_name` snapshot on immutable `api_request_revisions`, or `published_snapshot` on `test_cases`) only when:
  1. Historical immutability requires preserving a point-in-time snapshot even if the source user/entity changes or is deleted, OR
  2. Measured read-hot-path latency proves a join bottleneck that an index cannot solve.
- Document every intentional denormalization in the migration header and ADR.

## Primary Keys & Foreign Keys
- **Primary Keys**: Every table must have a primary key.
  - Use `uuid primary key default gen_random_uuid()` for externally referenced/distributed/client-generated entities (`workspaces`, `api_collections`).
  - Use `bigint generated always as identity primary key` for high-volume append-only logs (`activity_log`, event streams) to avoid random B-tree index fragmentation.
  - Use composite PKs `(workspace_id, user_id)` or `(workspace_id, entity_id, revision)` for join/membership/version tables.
- **Tenant-Aware Foreign Keys**:
  - Put `unique (workspace_id, id)` on parent tables and reference `(workspace_id, parent_id)` in child tables so a child row can **never** link to a parent in another tenant, even via bug or RPC oversight.
- **Delete Semantics (`ON DELETE`)**:
  - `ON DELETE CASCADE`: Owned workspace/member/revision children when parent deletion genuinely destroys them.
  - `ON DELETE SET NULL`: Audit/authorship references (`created_by`, `updated_by`, `actor_id` referencing `auth.users(id)`) so deleting a user account preserves shared team work (`20261223100000_account_deletion_keeps_shared_rows.sql`).
  - `ON DELETE RESTRICT` (default): Protect financial/audit/evidence records that must block accidental parent removal.

## Soft Deletes, Tombstones, and Immutability
- **Sync-capable tables**: Use `deleted_at timestamptz` (and `deleted_by uuid`) when clients sync incrementally via `updated_at` (`test_cases`, `suites`, `api_collections`). Create partial indexes `where deleted_at is null` for live queries and schedule periodic tombstone cleanup (`private.apply_retention()`).
- **Immutable revisions**: For versioned configurations/snapshots (`api_request_revisions`, `security_execution_approvals`), block `UPDATE` via a `BEFORE UPDATE` trigger (allowing only `created_by` nullification on account deletion or `revoked_at` single-transition).

## JSONB Usage Guidelines
- **Good for JSONB**: Semi-structured step arrays, assertion configs, redaction-cleaned payloads, audit `detail` maps—when schema varies per step kind and queries do not filter heavily on deep nested keys.
- **Bad for JSONB**: Foreign keys, tenant IDs, RBAC roles, status enums, timestamps, or columns requiring strict relational integrity. Keep those as typed first-class SQL columns.
- **Payload Caps**: Enforce `octet_length(...)` or `jsonb` size bounds (`check (pg_column_size(steps) <= ...)` or `check (length(...) <= ...)`) and offload payloads > ~256 KB (recordings, screenshots, HTML reports) to Supabase Storage.

## Naming Conventions & Auditable Columns
- Lowercase `snake_case` everywhere: plural table names (`test_cases`, `api_runs`), singular enums/helper types (`workspace_role`).
- Index naming: `<table>_<purpose>` (e.g., `api_collections_live`, `security_audit_scope`).
- Constraint naming: explicit or deterministic `<table>_<col>_check` / `<table>_<cols>_fkey`.
- Standard audit columns on mutable shared tables:
  `created_by uuid references auth.users(id) on delete set null`, `created_at timestamptz not null default now()`, `updated_by uuid references auth.users(id) on delete set null`, `updated_at timestamptz not null default now()`.
