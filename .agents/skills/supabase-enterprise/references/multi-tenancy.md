# Multi-Tenant SaaS Architecture

## Bhramastra Tenant Hierarchy
- **Root Tenant**: `public.workspaces (id, name, owner_id)`
- **Membership & Roles**: `public.workspace_members (workspace_id, user_id, role)` where `role` is `public.workspace_role` (`'owner' | 'admin' | 'reviewer' | 'tester'`). Single owner enforced by partial unique index `workspace_members_one_owner`.
- **Workspace Rules**: `public.workspace_settings (workspace_id, sign_in_methods, allowed_domains, approvals_required, allow_self_approval, retention...)`.
- **Domain/Sub-Scope**: Projects, API collections, suites, and environments live inside a `workspace_id`.

## Tenant Isolation Rules (Zero Cross-Tenant Leakage)
1. **Every tenant-scoped table must carry `workspace_id uuid not null`**. Never infer tenant from a parent join alone when RLS can check `workspace_id` directly on the row (avoids expensive nested joins inside RLS predicates).
2. **Composite Foreign Keys & Uniques**:
   - Declare `unique (workspace_id, id)` on parent tables.
   - Child tables use `foreign key (workspace_id, parent_id) references parent(workspace_id, id)` so a malicious or buggy caller cannot attach their row to another workspace's parent ID.
   - Natural keys (names, slugs, emails) must be unique **per tenant**: `unique (workspace_id, lower(name))` where `deleted_at is null`—never globally unique unless intentionally global.
3. **Database-Enforced Authorization**:
   - Never rely on React UI hiding (`feature-access.md` explicitly warns: feature flags hide UI, they are NOT security).
   - Never trust `workspace_id` passed in a client payload without verifying `private.my_role(p_workspace)` (or RLS `using (private.my_role(workspace_id) is not null)`).
4. **Anti-Enumeration**:
   - When `private.my_role(p_workspace)` is `null`, fail closed without revealing whether the workspace ID exists (`not_found` / empty RLS result set) and never write an audit event into an unverified tenant (`20270110090000_security_foundation.sql`).
5. **Account & Member Offboarding**:
   - On `remove_member`, revoke member-scoped machine tokens (`mcp_tokens`, execution grants) immediately in the same transaction.
   - When a workspace updates `sign_in_methods` or `allowed_domains`, `private.my_role()` automatically filters out members whose current JWT provider is no longer permitted (except the `owner`, preventing total lockout).
   - On `delete_my_account()`, keep shared team rows intact with `created_by = null` rather than cascading away team suites/test cases.

## Service & Machine Identities
- **CI Tokens / MCP Tokens**:
  - Stored hashed (SHA-256) in `private.ci_tokens` / `private.mcp_tokens` with `workspace_id`, `revoked_at`, and `expires_at` / `last_used_at`.
  - Validated server-side in Edge Functions via `service_role` calling a strictly scoped RPC (`public.ci_suites(p_token_hash)`, `public.mcp_authorize(p_token_hash, p_tool)`).
  - Never issue a broad `service_role` JWT to a CI runner or external client.

## Validation Scope for Every Tenant Feature
Every tenant-scoped feature must have negative tests proving isolation across:
- `SELECT`, `INSERT`, `UPDATE`, `DELETE`
- `RPC` calls (`public.*` functions)
- `Storage` object paths (`workspace/<workspace_id>/...`)
- `Realtime` private channels (`runs:<workspace_id>:<user_id>`)
