# API Workbench plans

One plan per feature. Each plan can be given to any AI (or a person) on its own: it says what exists, what to build,
which files to touch, the tests, and when it is done. The programme documents stay the source of truth for the
bigger picture: [Workbench README](../../Workbench/README.md), [requirements](../../Workbench/02-requirements.md),
[LLD](../../Workbench/04-design-lld.md), [agent work plan](../../Workbench/07-agent-work-plan.md).

The initial release included shared contracts, engine (compile, variables, auth, OAuth 2.0, runner,
redaction), the extension browser runner and bridge, secrets and destination approval, the Console editor, Send,
import (OpenAPI, Postman, cURL), saved requests with revisions and conflicts, variable profiles, timing tab.

## Implementation status

| Plan | Work available in the repository | Pending |
| --- | --- | --- |
| 01 | Multipart and binary request bodies with file re-selection and metadata-only persistence | Live verification against the supported browser versions |
| 02 | Redirect and cookie engine, plus Console request settings | Live redirect following and custom cookie sending on a supported transport |
| 03 | Copy as cURL and Postman v2.1 export | Version-specific interoperability checks outside the repository |
| 04 | Persistent tabs, draft restoration, and revision conflict indicators | Live browser verification |
| 05 | Shared environments, revision conflicts, and allowed-host checks | Companion and Cloud execution |
| 06 | Workbench role checks and structured activity | See [roles and activity log](./06-roles-and-activity-log.md) for acceptance checks |
| 07 | Manual auth-profile settings and saved secret references | Request integration and execution extensions |
| 08 | Companion transport, cookie store, extension bridge, and `RunnerPicker` | OS keyring library choice (spike S5; `keyring.ts` uses `createUnavailableKeyring()`), OS checks, TLS/HTTP2 timing, e2e-backend comparison, and Computer OAuth tokens |
| 09 | SSRF corpus (`packages/api-testing/src/ssrf`), `DestinationGuard`, gateway HTTP server, `supabaseAuthorizer.ts`, and `infra/gateway/` Dockerfile/compose/egress files | `server/api/gateway/main.ts` stays unwired (`unwiredAuthorizer` / `unwiredTransport`) until security execution controls complete; real undici transport, Console Cloud runner option, and verified firewall test |
| 10 | Typed checks and extractions saved with a request (migration `20261231120000`), the Tests editor, results in the response's Tests tab, kept values for later requests, `checkResponse` shared with the suite runner, `not_checked` instead of a false pass | Suggestions from a schema or the last response; extraction inside the streaming runner |
| 11 | API suites: steps pinned to request revisions, CSV or JSON data file (1 MB, 1,000 rows, secret-looking columns refused), immutable suite revisions, reviewer approval that pins a revision (migration `20270101090000`), the API suites page | Per-step overrides and column mapping in the UI (stored and validated, no editor yet) |
| 12 | Migration `20270107090000` (runs, steps, results, events, jobs with leases and fencing, schedules), pure suite runner with the unknown-outcome rule, cloud worker in `server/api/worker` with chaos test, schedule helpers, Console run button with live progress, cancel, detail and comparison | Cloud dispatch/claims remain fail-closed (`security_block_cloud_dispatch` in `20270110090000_security_foundation.sql`); local Computer execution through the extension, Schedules page in the Console, worker deployment, `pg_cron` setup, runbook |
| 13 | Git pack format and credential checker, `bhramastra-api` CLI (`run`, `pack check`, exit codes 0 to 3, JUnit and JSON reports, `--publish` with a CI token, migration `20270108090000`, `ci-api-publish` Edge Function), GitHub Actions and Azure templates | Plan 12's full runner behind the CLI (a small local loop is used), `pack pull`, Console export of a pack, a CI smoke job, publishing to npm |
| 14 | Migration `20270102090000` (hosted secret references over Supabase Vault, write-only set/list/delete, daily usage, `api_retention_days`, proof of domain control), admin panels under **Workbench hosted** | `api_secret_resolve` and `api_retention_cleanup` are intentionally fail-closed (`20270110090000_security_foundation.sql`) until action-bound security approvals and multi-store cleanup (`20270112`–`20270113`) are wired; gateway/worker usage increments, DNS and well-known lookup, cost per suite run |
| 15 | Download a complete displayed text response, local history store (`src/apiWorkbench/historyStore.ts`), migration `20270103090000` (`api_history`, `api_history_bodies`), Console `HistoryDrawer`, and Storage orphan cleanup (`20270116090000`) | Binary response viewer download parity and Storage upload wiring from the Console share dialog |
| 16 | Migration `20270104090000` (`api_spec_revisions`, `api_operations`, `api_evidence_links`), pure matcher, bridge schemas, drafts from spec examples, Console Evidence panel and Coverage view | Extension side (`EVIDENCE_CANDIDATES` via Browser platform C2), OpenAPI import calling `api_keep_spec`, handing draft to Workbench editor tab, step picker and pilot notes |
| 17 | Item **A** (OAuth 2.0 password grant, migration `20270105090000`, `oauthPrompt.ts`) built. Additional Console capabilities (`spec-hub`, `native-git`, `mock-servers`, `simulator`) also present | Items **B–F** (Digest/SigV4/mTLS, `pm.*` script sandbox, published docs, GraphQL/SSE/WebSocket/gRPC, self-hosted runner pools) |

## The plans

| # | Plan | Requirements | Size | Release | Needs first |
| --- | --- | --- | --- | --- | --- |
| 01 | [Request bodies: multipart and binary](./01-request-bodies.md) | WB-REQ-02 | M | R1 | none |
| 02 | [Redirects and cookie jar](./02-redirects-and-cookies.md) | WB-EXE-03, 04 | M | R1 | none |
| 03 | [Export: copy as cURL and Postman v2.1](./03-export-curl-postman.md) | WB-REQ-06, WB-IMP-05 | S | R1 | none |
| 04 | [Tabs and drafts that survive a reload](./04-tabs-and-drafts.md) | WB-REQ-05 | M | R1 | none |
| 05 | [Environments and allowed hosts](./05-environments-and-hosts.md) | WB-ENV-01, WB-ADM-01 | L | R1 | none |
| 06 | [Roles and the activity log](./06-roles-and-activity-log.md) | WB-ACC-02, 03 | M | R1 | none |
| 07 | [Auth profiles and run overrides](./07-auth-profiles-and-overrides.md) | WB-EXT-01, 02, 03, 07, 09 | L | R1 | 05 |
| 08 | [Companion runner](./08-companion-runner.md) | WB-EXE-01, 03, 04, 06 (Digest, mTLS later) | L | R1 | 02 |
| 09 | [Cloud gateway and destination guard](./09-cloud-gateway.md) | WB-EXE-08, WB-ADM-04 | L | R1 | 08 (code part built, see its Status) |
| 10 | [Assertions and extraction](./10-assertions-and-extraction.md) | WB-AST-01 to 04 | L | R2 | none |
| 11 | [Suites, data rows and approval](./11-suites-and-approval.md) | WB-RUN-01, 02 | L | R2 | 10, 05 |
| 12 | [Runs, worker queue and schedules](./12-runs-worker-and-schedules.md) | WB-RUN-03 to 06, NFR-REL-02 | L | R2 | 11, 09 |
| 13 | [CLI, Git pack and CI templates](./13-cli-git-pack-ci.md) | WB-CI-01 to 03, WB-IMP-05 | L | R2 | 11 |
| 14 | [Hosted secrets, usage and retention](./14-hosted-secrets-usage-retention.md) | WB-ENV-03, WB-ADM-02, 03 | M | R2 | 09 |
| 15 | [Shared history and kept response bodies](./15-history-and-kept-bodies.md) | WB-RES-02, 05, NFR-PRIV-01 | M | R1/R2 | 14 for storage (merged; Storage upload from Console share dialog pending) |
| 16 | [Evidence: browser step to API call](./16-evidence-browser-to-api.md) | WB-EVD-01 to 03, WB-EXT-10 | L | R3 | 11, Browser platform C2 |
| 17 | [R4 parity: password grant, more auth, scripts, protocols](./17-r4-parity.md) | WB-EXE-05b, 06, WB-IMP-06 | XL | R2 to R4 | decision per item |

**Plan 16 (merged core, extension C2 source pending):** migration, matcher, exchange source port with a fake, bridge
message schemas, drafts from spec examples, Console Evidence panel and Coverage view are in `main`. The extension side
that reads real exchanges from Browser platform C2 is not built; see the end of [plan 16](./16-evidence-browser-to-api.md).

Order that keeps people out of each other's way: **01 to 06 in parallel**, then 07 and 08, then 09, 10, 11, then
12, 13, 14, 15, then 16, then 17. Plans with "none" can start today.

## How to hand a plan to an AI

Paste this, with the plan file named:

```
Work in the Bhramastra repo (read CLAUDE.md and AGENTS.md first).
Build the feature in docs/plans/workbench/<file>. Follow the repo's feature workflow
(.claude/skills/feature-workflow/SKILL.md): confirm the "What exists" section against the code, then build the
slices in order, test first, one commit per slice.
Branch from a fresh main: feature/workbench-<slug>.
Do not apply migrations to hosted Supabase, never read .env files, never merge the pull request.
Finish with `pnpm verify --full`, the docs update named in the plan, and a pull request using the handoff note below.
```

Before starting, the AI must check that the plan's "What exists" is still true (code moves fast), and write down
any difference in the pull request.

## Rules that apply to every plan

1. **Contracts first.** A new type, event, RPC or bridge message lands in `packages/api-contracts` (or a migration)
   before code uses it. Keep the bridge `protocol` version; add a new message, do not change an old one.
2. **The engine stays pure.** `packages/api-core` imports no browser, Node-only, Supabase or React API
   (NFR-MAINT-01; `packages/api-contracts/src/architecture.test.ts` and `web/src/__tests__/architecture.test.ts`
   fail on a bad import).
3. **Secrets are names, never values** in saved requests, history, runs, logs, exports and error text. Add a canary
   test: put a known secret in the input and assert it appears nowhere in the output.
4. **Migrations**: new file in `supabase/migrations/` with a timestamp after the newest one, row-level security,
   tests in `supabase/tests/` (PGlite), every RPC begins with `private.require_api_workbench(...)`, and the PR says
   "apply before merging". An agent never applies it.
5. **UI** uses `@bhramastra/ui` and colour tokens only, copy follows [UX rules](../../ux-rules.md), keyboard
   reachable, tested with Testing Library; extension windows follow the existing prompts in `src/apiWorkbench/`.
6. **Docs**: update [docs/Workbench/README.md](../../Workbench/README.md) (a short paragraph for the user) and add an
   ADR to [the decision log](../../Workbench/09-decision-log.md) if a decision changes.
7. Everything ships behind the workspace setting `api_workbench`.

## Handoff note (put in every pull request)

```
Plan: docs/plans/workbench/<file>
Requirement IDs covered:
What changed (paths):
Contracts or migrations added (migration must be applied before merge: yes/no):
Tests added (level, file):
Differences from the plan, and why:
Not done or not verified, and why:
Follow-ups for other plans:
```

**Build status of plan 08 (Companion runner):** code done, security review and keyring decision pending; see the
[status in the plan](./08-companion-runner.md#status-2026-12-22).
