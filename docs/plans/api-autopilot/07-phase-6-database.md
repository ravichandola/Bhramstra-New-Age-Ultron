# Phase 6: Database

Branch: `feature/api-autopilot-database`. Size: M. Needs: phase 1 (contracts). Can run beside phases 2 to 5.

**Goal:** store test plans and answers per workspace with row-level security, behind RPCs, plus the feature switch.

## What exists (copy these patterns, do not invent new ones)

- `supabase/migrations/20270101090000_api_suites.sql`: private tables, `enable row level security`, `revoke all`,
  `private.shared_row_write()` trigger, `security definer` functions in `public` that check membership and role, an
  optimistic-concurrency `save` that returns `conflict` with the head, soft delete, and the `grant execute` block.
- `private.api_role_allows(role, action)` mirrors `packages/api-contracts/src/workbenchRoles.ts`. Use action
  `suite.write` for every write here (owner, admin, reviewer, tester). Reading needs workspace membership only.
- `supabase/tests/apiSuites.test.ts` + `supabase/tests/db.ts`: PGlite tests. Copy its setup.
- Feature switches: `docs/feature-access.md` (catalog entry, migration adding the id, `featureAccess.test.ts`
  compares them).

## Migration `supabase/migrations/<timestamp>_api_test_plans.sql`

Use a timestamp later than the newest file in `supabase/migrations/` at the time you build (today the newest is
`20270115090000_security_enterprise_sso.sql`). First line comment: what it is and the file it must run after.

```sql
create table private.api_test_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  spec_title text not null check (char_length(spec_title) between 1 and 200),
  spec_version text not null check (char_length(spec_version) between 1 and 80),
  spec_hash text not null check (spec_hash ~ '^[0-9a-f]{64}$'),
  revision integer not null default 1 check (revision >= 1),
  state jsonb not null check (jsonb_typeof(state) = 'object' and pg_column_size(state) <= 4194304),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  unique (workspace_id, id)
);

create table private.api_test_plan_answers (
  workspace_id uuid not null,
  plan_id uuid not null,
  question_id text not null check (char_length(question_id) between 1 and 400),
  answer jsonb not null check (jsonb_typeof(answer) = 'object' and answer ? 'type' and pg_column_size(answer) <= 8192),
  answered_by uuid references auth.users (id) on delete set null,
  answered_by_name text,
  answered_at timestamptz not null default now(),
  primary key (workspace_id, plan_id, question_id),
  foreign key (workspace_id, plan_id) references private.api_test_plans (workspace_id, id) on delete cascade
);
```

Plus: live index `(workspace_id) where deleted_at is null`; RLS on both; `revoke all ... from public, anon,
authenticated`; the `shared_row_write` trigger on `api_test_plans` if its columns fit (otherwise set
`updated_by`/`updated_at` in the functions).

## RPCs (all `security definer`, `set search_path = ''`, `p_workspace uuid` first)

| Function | Returns | Rules |
| --- | --- | --- |
| `api_test_plan_list(p_workspace)` | jsonb array of `{ id, title, specTitle, specVersion, revision, updatedAt, updatedByName }`, newest first | member |
| `api_test_plan_open(p_workspace, p_id)` | `{ plan: { id, title, revision, state, updatedAt, updatedByName }, answers: [{ questionId, answer, answeredByName, answeredAt }] }` | member; `api_missing` error (copy the suites' `api_missing_suite` style) when deleted or absent |
| `api_test_plan_create(p_workspace, p_title, p_state)` | the opened plan | `suite.write`; reads `specTitle`, `specVersion`, `specHash` from `p_state`; `p_state->>'format' = '1'` |
| `api_test_plan_save(p_workspace, p_id, p_state, p_expected_revision)` | `{ status: 'saved', plan }` or `{ status: 'conflict', plan: <head> }` | `suite.write`; bumps `revision`; `unchanged` when `state` is equal (no bump) |
| `api_test_plan_rename(p_workspace, p_id, p_title)` | void | `suite.write` |
| `api_test_plan_answer(p_workspace, p_id, p_question_id, p_answer)` | the stored answer, or null when `p_answer` is null (deletes) | `suite.write`; upsert; sets `answered_by`, `answered_by_name` from the profile like suites set `created_by_name` |
| `api_test_plan_delete(p_workspace, p_id)` | void | `suite.write`; soft delete |

Each write adds an activity entry the way `api_suite_*` functions do (search for the activity insert in the suites
migration and copy it, action names `test_plan.create`, `test_plan.save`, `test_plan.answer`, `test_plan.delete`).
The database does not validate the inside of `state`; the Console validates with `testPlanStateSchema` before saving.
It does check the answer's `type` is one of `status_codes, choice, value, confirm, rule, skip`.

## Feature switch `api_autopilot`

Follow `docs/feature-access.md`: an entry in `src/shared/featureCatalog.ts` (label `API Autopilot`, area console),
the id added to `private.features` in this same migration, and `featureAccess.test.ts` kept green.

## Console adapter

`web/src/application/ports.ts`:

```ts
export interface TestPlanSummary { id: string; title: string; specTitle: string; specVersion: string; revision: number; updatedAt: string; updatedByName: string | null }
export interface OpenedTestPlan { id: string; title: string; revision: number; state: TestPlanState; answers: StoredAnswer[]; updatedAt: string; updatedByName: string | null }
export type TestPlanSaveOutcome = { status: 'saved' | 'unchanged'; plan: OpenedTestPlan } | { status: 'conflict'; head: OpenedTestPlan };
export interface TestPlanRepository {
  list(workspaceId: string): Promise<TestPlanSummary[]>;
  open(workspaceId: string, id: string): Promise<OpenedTestPlan>;
  create(workspaceId: string, title: string, state: TestPlanState): Promise<OpenedTestPlan>;
  save(workspaceId: string, id: string, state: TestPlanState, expectedRevision: number): Promise<TestPlanSaveOutcome>;
  rename(workspaceId: string, id: string, title: string): Promise<void>;
  answer(workspaceId: string, id: string, questionId: string, answer: Answer | null): Promise<StoredAnswer | null>;
  remove(workspaceId: string, id: string): Promise<void>;
}
```

Add `testPlans?: TestPlanRepository` to the services interface next to `apiSuites?` and wire it where `apiSuites` is
wired (search `apiSuites:` under `web/src`). Implement `web/src/infrastructure/supabase/testPlanRepository.ts` the
way `apiSuiteRepository.ts` is written, parsing what comes back with the contracts' schemas (a row that fails to parse
is an error with a plain message, not a crash).

## Tasks

### Task 6.1 Migration and database tests

- [ ] Failing PGlite tests in `supabase/tests/apiTestPlans.test.ts`:
  - a tester creates, opens, saves (revision 2), and a second save with `p_expected_revision 1` returns `conflict`
    with the head at revision 2; saving the same state returns `unchanged`;
  - every write checks `private.api_role_allows(role, 'suite.write')` (today all four roles have it; test that the
    check is called by making a test role helper return false, the way `apiSuites.test.ts` tests approval rights);
  - a member of another workspace cannot list, open or answer;
  - an answer upserts (second answer replaces the first), `null` deletes it, `answered_by_name` is filled;
  - an answer of `{ "type": "guess" }` is refused; a 9 KB answer is refused; a 5 MB state is refused;
  - deleting hides the plan from `list` and `open`;
  - direct `select` on the private tables as `authenticated` fails.
- [ ] Write the migration, pass, run `pnpm test` for `supabase/tests`, commit `Database: test plans and answers for
  API Autopilot`.

### Task 6.2 Repository

- [ ] Failing tests in `web/src/infrastructure/supabase/testPlanRepository.test.ts` with a fake RPC client (copy
  `apiSuiteRepository.test.ts`): calls the right RPC with the right arguments; maps rows; turns `conflict` into
  `{ status: 'conflict', head }`; a malformed `state` becomes an error whose message says the plan could not be read.
- [ ] Implement, pass, commit `Admin Console: test plan repository`.

## Done when

`pnpm verify` passes, the architecture test passes, and the PR description says the migration must be applied before
merging (repository rule).
