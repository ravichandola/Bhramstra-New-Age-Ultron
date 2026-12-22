# Database Architecture: Local and Production

This guide explains where Bhramastra's databases live, what differs between the local Docker stack and hosted production Supabase, and how migrations safely move from local development to production. For table-by-table schema details, see [Supabase backend](../supabase-backend.md).

## Overview

```mermaid
flowchart LR
  subgraph Laptop["Developer Workstation"]
    Ext["Chrome Extension<br/>Dexie / IndexedDB<br/>(local source of truth)"]
    Console["Admin Console<br/>pnpm admin:dev"]
    subgraph Docker["Docker: Local Supabase"]
      LAuth["Auth"]
      LApi["REST API :54321"]
      LDb[("Postgres 17 :54322")]
      LMail["Mailpit :54324<br/>(6-digit OTP inbox)"]
    end
  end
  subgraph Cloud["Production: Hosted Supabase (Tokyo, ap-northeast-1)"]
    PAuth["Auth: Google, Microsoft, GitHub, Email"]
    PApi["REST + Realtime"]
    PDb[("Postgres 17 + RLS")]
    PStore["Storage: failure screenshots, recordings"]
    PFn["Edge Functions: send-invites, jira, mcp, ci-suites, purge-storage"]
  end
  Ext -->|"pnpm start"| LApi
  Console -->|"pnpm start"| LApi
  Ext -.->|"pnpm start --cloud"| PApi
  Console -.->|"pnpm start --cloud"| PApi
  LApi --> LDb
  PApi --> PDb
```

Bhramastra is **local-first**: recordings, local drafts, and suites live in Dexie (IndexedDB) on each machine. Supabase is an **optional** shared team copy—if the remote backend is unreachable or reset, local work remains intact.

## Local vs. Production

| Aspect | Local (Docker) | Production (Hosted) |
| --- | --- | --- |
| **Host** | Developer machine via `supabase start` | Supabase Cloud, project **Bhramastra** (`ap-northeast-1`) |
| **Provisioning** | `pnpm db:start` or `pnpm start` | Managed project via Supabase Dashboard / CLI |
| **PostgreSQL** | Version 17, port `54322` | Managed PostgreSQL 17 |
| **REST API** | `http://127.0.0.1:54321` | Project URL `https://<project-ref>.supabase.co` |
| **Keys** | Ephemeral demo keys from `supabase status` written to `.env.e2e` (git-ignored) | Production URL and public anon key in `.env` (git-ignored) |
| **Migrations** | `supabase start` / `pnpm db:reset` applies `supabase/migrations/*.sql` automatically | Explicit deployment via `supabase db push --remote` (or SQL Editor + `migration repair`) |
| **Data** | Disposable test fixtures (`pnpm db:reset` wipes local state) | **Live user & workspace data** — never reset |
| **Sign-in** | Email + password; 6-digit codes captured in Mailpit (`http://127.0.0.1:54324`) | Google, Microsoft, GitHub, and email + password |
| **Edge Functions** | **Off** by default (`edge_runtime.enabled = false` in `supabase/config.jsonc`) | **Active** (`send-invites`, `jira`, `mcp`, `ci-suites`, `ci-api-publish`, `purge-storage`, etc.) |
| **Storage** | **Off** by default (`storage.enabled = false`) | **Active** (`workspace` private bucket + retention purge) |
| **Realtime** | **Off** by default (`realtime.enabled = false`) | **Active** (`test_cases` + private `runs:` broadcast channel) |
| **Studio UI** | **Off** by default (configurable on port `54323`) | Supabase Dashboard |
| **Daily retention** | Not scheduled locally | `pg_cron` (`03:17 UTC`+) or daily `purge-storage` Edge Function |
| **Email confirmation** | Enabled (6-digit OTP) | Enabled (6-digit OTP) |

> **Rule of thumb:** Anything broken locally is disposable; every change against production affects real users and workspaces.

## When to Use the Local Database

| Task | Command |
| --- | --- |
| Run database, extension, and Admin Console together | `pnpm start` |
| Start / stop local Supabase (preserves local data) | `pnpm db:start` / `pnpm db:stop` |
| Wipe local database and replay all migrations from scratch | `pnpm db:reset` *(destroys local test data)* |
| Backend E2E suite (sign-in, workspaces, access control) | `pnpm test:e2e:backend` |
| Functional regression suite | `pnpm test:functional` or the Console **Functional tests** page |
| Fast SQL / RLS tests without Docker (PGlite) | `pnpm test` (`supabase/tests/`) |

`pnpm start --cloud` targets the hosted project configured in `.env`. Never run automated tests against production—both the functional runner and `scripts/e2e-env.mjs` reject non-localhost targets.

## Schema Layout

Both environments share the exact same schema built sequentially from `supabase/migrations/`:

- **`public` schema**: API-exposed tables (`workspaces`, `workspace_members`, `workspace_settings`, `test_cases`, `suites`, `regression_runs`, `scan_reports`, `activity_log`, `security_audit_events`, etc.) and `SECURITY DEFINER` RPC entrypoints.
- **`private` schema**: Internal helper functions, feature flags (`private.features`, `private.disabled_features`), retention/storage cleanup (`private.storage_trash`), API Workbench tables (`private.api_*`), and security controls (`private.security_*`). Direct access is revoked from `public`, `anon`, and `authenticated`.
- **Row-Level Security (RLS)**: Enabled across `public` and `private` tables. Real authorization lives in the database; hiding UI tabs only controls visibility ([Feature access](../feature-access.md)).

```mermaid
erDiagram
  workspaces ||--o{ workspace_members : has
  workspaces ||--|| workspace_settings : has
  workspaces ||--o{ test_cases : has
  workspaces ||--o{ suites : has
  workspaces ||--o{ regression_runs : has
  workspaces ||--o{ activity_log : logs
```

## Migration Lifecycle: Local to Production

Every database change must be a new timestamped SQL file in `supabase/migrations/<YYYYMMDDHHMMSS>_<slug>.sql`. **Never edit an already-merged or applied migration**; create a new forward migration instead.

```mermaid
flowchart TD
  A["Author forward migration<br/>(with RLS + grants)"] --> B["Add PGlite tests<br/>supabase/tests/"]
  B --> C["pnpm test"]
  C --> D["Apply locally<br/>pnpm db:reset or supabase db push"]
  D --> E["pnpm test:functional"]
  E --> F["Note in PR: apply before merging"]
  F --> G["Dry-run & push to production<br/>supabase db push --remote --dry-run"]
  G --> H["Verify parity<br/>supabase migration list --remote"]
```

### Applying Migrations Safely to Production

1. **Inspect pending migrations first**:
   ```sh
   pnpm exec supabase migration list --remote
   pnpm exec supabase db push --remote --dry-run
   ```
2. **Apply via Supabase CLI** (preferred, updates `schema_migrations` atomically):
   ```sh
   pnpm exec supabase db push --remote
   ```
3. **If you ever run a migration manually in Supabase SQL Editor**, record it immediately so future `db push` runs do not re-execute it:
   ```sh
   pnpm exec supabase migration repair --remote --status applied <timestamp>
   ```
4. **Verify local and remote match**:
   ```sh
   pnpm exec supabase migration list --remote
   ```
   Every migration timestamp should match across both **Local** and **Remote** columns.

### Applying a Single Migration Locally When Switching Branches

If your local database has migrations from another branch, `supabase migration up` may report `MigrationMissingLocalError`. Apply a file directly or reset:

```sh
docker exec -i supabase_db_bhramastra psql -U postgres -v ON_ERROR_STOP=1 -q < supabase/migrations/<file>.sql
```

Or run `pnpm db:reset` to rebuild a clean local database from `main` (wipes local test data).

## Common Pitfalls & Safeguards

| Mistake | Consequence | Prevention |
| --- | --- | --- |
| Running SQL Editor manually without `migration repair` | Next `db push` retries the SQL and fails with `already exists` | Run `supabase db push --remote`, or run `migration repair` right after SQL Editor |
| Merging app code before applying its migration | Production clients call missing RPCs or columns | Document required migrations in the PR's **Before merging** section |
| Running `supabase db reset --linked` | **Wipes the remote/production database** | Never pass `--linked` or `--remote` to `db reset` |
| Leaving test fixtures in local DB | Dirty local state during manual QA | The functional suite cleans up via `DisposalContext` |
| Exposing or printing `.env` / `.env.*` | Leaks project credentials | Never read, print, or commit `.env*` (use `.env.example` only) |

## Further Reading

| Topic | Document |
| --- | --- |
| Tables, columns, and sync design | [Supabase backend](../supabase-backend.md) |
| Role enforcement and feature flags | [Feature access](../feature-access.md) |
| Admin Console & Edge Function setup | [Admin Console](../admin-console.md#set-up-the-database-and-functions) |
| Local backend E2E & functional tests | [Testing](../testing.md#backend-e2e-against-a-local-supabase) |
