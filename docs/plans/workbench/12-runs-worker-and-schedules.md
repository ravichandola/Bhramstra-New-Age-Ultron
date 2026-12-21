# 12 Runs, worker queue and schedules

Size: L. Requirements: WB-RUN-03, 04, 05, 06, NFR-REL-02, NFR-PERF-04, WB-EXT-06. Release: R2.
Branch: `feature/workbench-runs`. Needs plans 11 (suites) and 09 (cloud gateway). Security review required.

## What exists

- Suites are defined by plan 11 and not executed. LLD §11 describes `api_runs`, `api_run_steps`,
  `api_assertion_results`, `api_run_events`, `api_artifacts`, `api_jobs`. The repo's existing **web runs** queue
  (`docs/web-runs-design.md`) is a pattern for local jobs claimed by their owner.
- No worker, no `server/api/worker`.

## Goal

Run an approved suite on the **Computer** runner (from the extension or companion) or in the **Cloud** (a worker
claims a queued job). Runs show live progress, survive a page reload, can be cancelled, never retry an ambiguous
write, can run on a schedule and can be compared with the last comparable good run.

## Non-goals

Parallel steps inside one run, distributed fan-out of data rows (rows run in sequence in R2), Redis or Kubernetes.

## Design decisions

1. **Postgres is the queue** (ADR-004). `api_jobs` with `kind in ('cloud','local')`; claim query with
   `for update skip locked`, a 60 s **lease**, an `attempt` counter as a **fencing token**: every worker write checks
   `lease_until > now()` and the attempt. Heartbeat extends the lease every 20 s.
2. **Idempotency:** `unique (workspace_id, created_by, idempotency_key)` on `api_runs`; the Console sends a key per
   Run click so a double click makes one run.
3. **Outcome unknown** (WB-RUN-04): a step with a non-idempotent method (`POST`, `PATCH`, `DELETE`, or `PUT` unless
   the request is flagged idempotent) whose connection dropped **after** the runner reported `onSent()` gets
   `outcome: 'unknown'`; on resume the worker **does not send it again**, the run verdict is `needs_attention`.
   Idempotent reads may retry once if the first attempt never reached `onSent`.
4. **Events:** the run writes ordered `api_run_events` (`seq`); the Console reads them through a realtime
   subscription or polling with `after_seq`, so a reload resumes the view. Event payloads are the existing typed
   events (no bodies beyond the preview cap; redacted).
5. **Schedules:** `api_schedules (workspace_id, suite_id, cron, timezone, environment_id, enabled)`; only an
   **approved** suite revision may be scheduled (it runs the approved revision). A small scheduler job (Postgres
   `pg_cron` if available on the project, otherwise a worker loop) inserts jobs; a missed window runs at most once.
   Quotas per workspace (count and minimum interval 5 min).
6. **Compare:** RPC `api_run_compare(run_id)` finds the last run with the same suite revision and environment
   revision that **passed** and returns step-level differences (status, timings, assertion verdicts, body hash).
7. **Cancel:** sets `cancel_requested`; the worker aborts the in-flight request and records whether the request had
   left. **WB-EXT-06:** the worker dispatches by `kind` to registered handlers so security can add job kinds later.
8. **Local runs** (Computer): the extension claims `kind = 'local'` jobs owned by the user, like web runs today.
9. **Failure handling:** worker restart returns an expired lease to the queue; at most one step is repeated, never an
   ambiguous write (chaos test kills the worker between `onSent` and the response).

## Slices

1. Migration for runs, steps, results, events, jobs, schedules, artifacts (no bodies stored by default); PGlite tests
   for claim, lease expiry, fencing (an old worker cannot write), idempotency, RLS, roles, flag.
2. `packages/api-core` suite runner: sequential steps, variables from extraction, data rows, outcome rules,
   cancellation; pure and driven by ports; tests on the fixture server including connection reset after send.
3. Worker in `server/api/worker/` with claim, heartbeat and handlers table; integration test against PGlite or the
   backend e2e stack.
4. Local run path in the extension; shared event shape.
5. Console: Run button, live progress, run detail with steps, assertion results, comparison, cancel, runs list.
6. Schedules UI and RPCs; scheduler.
7. Chaos and resilience tests; docs and operations runbook.

## Acceptance

- The three scenarios in [Requirements §7](../../Workbench/02-requirements.md): interrupted write, cancel, reload
  mid-run keeps progress.
- Given two workers claim at once, then exactly one gets the job.
- Given a lease expires and a stale worker writes, then the write is rejected.
