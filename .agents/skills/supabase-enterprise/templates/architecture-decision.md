# ADR-<NNN>: <Short Decision Title>

- **Date**: <YYYY-MM-DD>
- **Status**: Proposed | Accepted | Superseded
- **Risk Tier**: Low | Medium | High (Auth / RLS / Multi-tenancy / Destructive DDL)

## Context & Current Need
<1-3 sentences describing the concrete product requirement and current scale—separate today's needs from future scaling.>

## Chosen Approach
<Exact tables, columns, schemas (`public` vs `private`), RPCs, Storage paths, or Realtime channels.>

## Rejected Alternative(s) & Why
- **Alternative**: <e.g., direct table writes without RPC / partitioning now / JSONB-only storage>
  - **Why rejected**: <e.g., bypasses four-eyes invariant / premature complexity / loses relational FK>

## Security & Tenant Isolation Impact
- Tenant key: `workspace_id` + composite FK `(workspace_id, ...)`
- Authorization boundary: <RLS policy / `private.require_role(...)` / `aal2` step-up>
- Negative tests required: <anon, cross-tenant, role escalation, direct table bypass>

## Performance, Retention & Cost Impact
- Expected row growth & index justification: <indexes added and queries they serve>
- Payload/Storage cap & retention: <e.g., >256 KB to `workspace` bucket, `keep_run_days` cleanup>

## Migration & Rollback Plan
- Migration file: `supabase/migrations/<timestamp>_<slug>.sql`
- Rollout order: <migration before app/Edge Function deploy?>
- Rollback / forward recovery: <exact safe revert or forward fix>
