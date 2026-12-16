# High-level design

## 1. Repository decision: one repository, separately deployed service

**Question:** should the Vaayu APIs live in a second repository and be integrated with Bhramastra as a service?

**Decision:** no second repository for now. Vaayu is a **separate service** (its own deployable, its own runtime, its own
secrets) that lives **in this monorepo**, behind a versioned contract. The boundary is enforced by code, so a later
move to its own repository costs a folder move and a package publish, not a redesign.

### Options compared

| Criterion | A. Monorepo, separate deployable (chosen) | B. Two repositories over HTTP | C. Two repositories plus a published contracts package |
| --- | --- | --- | --- |
| One feature touches a migration, the extension, the worker and the console | One branch, one pull request, one review | Two PRs that must merge and deploy in order | Two PRs plus a package release in between |
| Contract drift (types on the wire) | Impossible at build time: everyone imports `packages/vaayu-contracts` | Caught only at runtime or by hand-written contract tests | Caught when consumers upgrade, which they forget to do |
| Database rules (RLS, review functions) | Live with the code that calls them and are tested together in PGlite | Split: migrations in one repo, callers in the other | Same as B |
| CI and `pnpm verify` | One pipeline. Existing typecheck, tests and design lint cover it. | Two pipelines, cross-repo E2E is hard | Two pipelines plus release automation |
| Agentic workflow (`/feature-workflow`, architect and reviewer agents, CLAUDE.md rules) | Works as is | Has to be duplicated and kept in sync | Same as B |
| Independent deploy and scaling | Yes. The worker image builds from `services/vaayu-worker` alone. | Yes | Yes |
| Separate access control or IP protection | Weaker. Anyone with repo access sees the prompts. | Strong | Strong |
| Different language (for example Python for on-device ML) | Fine for a small service: `services/vaayu-speech` is Python, reused from Agent-vayu, and checks the shared contracts through exported JSON Schema | Natural | Natural |
| Team size today | One team, one maintainer | Overhead without benefit | Most overhead |

Option A is also the precedent already set by the API Workbench, whose gateway and workers are hosted Node services
in `packages/` of this repository ([Workbench HLD](../Workbench/03-architecture-hld.md)).

### What "split-ready" means here

1. `services/vaayu-worker` imports only `packages/vaayu-contracts`, `packages/vaayu-core` and npm packages, never
   `src/` or `web/src/`. An architecture test (like `web/src/__tests__/architecture.test.ts`) fails on any other
   import.
2. The extension and the console reach Vaayu only through Supabase (RPC, Storage and the `vaayu` Edge Function),
   never by calling the worker directly. The worker has no public HTTP endpoint. The one exception is the speech worker's
   authenticated command endpoint for Tell mode ([ADR-V15](./06-decision-log.md#adr-v15-tell-mode-is-built-on-the-ai-tester)).
3. Every message and job payload carries `contractVersion` (semver). Consumers accept the same major version and
   ignore unknown fields.
4. The worker has its own `package.json`, Dockerfile, environment and secrets, and its own CI job that builds the image.

### When to split into its own repository

Move Vaayu out when **any one** of these becomes true:

- A separate team owns it, or it gets its own release cadence that is blocked by extension releases.
- The prompts, evaluation sets or models become IP that not every Bhramastra contributor should see.
- A large part of the service moves to another language (for example a Python STT or ML service).
- A compliance scope (for example audio under DPDP data residency) needs separate access and audit for the code.

When that happens, publish `vaayu-contracts` as a versioned package, move `services/vaayu-worker` and `packages/vaayu-core`
to the new repository, and keep the migrations in this one, because they belong to the shared database.

## 2. Context

```mermaid
flowchart LR
  SME["SME / tester"] --> Ext["Chrome extension<br/>side panel, content scripts,<br/>offscreen document (Phase 2)"]
  Rev["Reviewer / admin"] --> Console["Admin Console"]
  Dev["Developer"] --> AITool["Claude / Cursor"]
  Ext --> Dexie[("Dexie")]
  Ext -->|"supabase-js, user session"| Supa
  Console -->|"supabase-js, user session"| Supa
  AITool -->|"personal MCP token"| MCP["Edge Function: mcp"]
  subgraph Supa["Supabase (Tokyo)"]
    EF["Edge Function: vaayu"]
    DB[("Postgres + RLS<br/>rules, jobs, settings")]
    ST[("Storage: workspace bucket")]
  end
  MCP --> DB
  EF --> DB
  EF --> ST
  Worker["vaayu-worker (Node)<br/>extract, generate"] -->|"service role, job queue"| DB
  Speech["vaayu-speech (Python)<br/>transcribe, reused from Agent-vayu"] -->|"service role, job queue"| DB
  Worker --> ST
  Speech --> ST
  Speech --> STT["STT vendor (Scribe or Sarvam)<br/>or local ONNX model"]
  Worker --> Claude["Claude API"]
  DB --> Runs["Existing suites, companion, CI"]
```

## 3. Building blocks

| Block | What it is | Code location |
| --- | --- | --- |
| **Contracts** | Zod schemas and types: utterance, API observation, evidence ref, rule kinds, question, conflict, job payloads, results. Depends on Zod only. | `packages/vaayu-contracts/` |
| **Core** | Pure functions: clock alignment, utterance attachment, URL templating, body shapes, promotion policy, candidate merging and agreement, conflict diff, boundary, pairwise and role-matrix expanders. Runs in the browser, Deno and Node. | `packages/vaayu-core/` |
| **Extension capture** | API evidence capture (extends the MAIN-world tracker), narration controller, offscreen recorder, permission page, upload client, Dexie tables | `src/vaayu/`, `src/collector/`, `src/entrypoints/offscreen/`, `src/entrypoints/mic-permission/` |
| **Extension UI** | Narration toggle, consent, captions, utterances on the timeline, "Send to Vaayu" after Stop | `src/features/vaayu/` |
| **Edge Function `vaayu`** | Thin API: checks session, workspace switch, narration policy and quota. Creates signed uploads, enqueues jobs, returns job status. | `supabase/functions/vaayu/` |
| **Migrations** | Tables, RLS, review functions, the `approved_rules` view, job queue, retention | `supabase/migrations/2026122…_vaayu_*.sql` |
| **Worker** | Claims `extract` and `generate` jobs, calls Claude, writes results through service-role functions | `services/vaayu-worker/` |
| **Speech worker** | Claims `transcribe` jobs. Built from Agent-vayu's `audio` package (STT adapters, VAD, silence check, local ONNX models), copied and tuned ([reuse plan](./08-agent-vayu-reuse.md)). | `services/vaayu-speech/` (Python) |
| **Console** | Understanding Report, rule detail and evidence viewer, questions, conflicts, role matrix, Vaayu settings, usage | `web/src/features/understanding/`, `web/src/domain/rules/` |
| **MCP** | `list_rules`, `get_rule` (approved only) | `supabase/functions/mcp/` |

## 4. Integration styles

| From → to | Style | Why |
| --- | --- | --- |
| Extension → Supabase | Existing supabase-js client with the user's session: RPC for reads and decisions, signed upload to Storage for audio and dossiers, `vaayu` Edge Function for jobs | Same auth, RLS and outbox patterns as test cases. No new host permission. |
| Console → Supabase | RPC and Edge Function, as above | Console layers already wrap Supabase in `infrastructure/` |
| Edge Function → worker | **Postgres queue** (`private.vaayu_jobs`). The worker polls with `FOR UPDATE SKIP LOCKED` and listens on `LISTEN vaayu_jobs` to wake early. | Transactional enqueue next to the data, no broker to run. Same as Workbench ADR-004. |
| Worker → database | Service-role key, but writes only through `private.vaayu_*` security-definer functions that take `job_id` and derive `workspace_id` from it | One place enforces tenant scope, even for the service role |
| Worker → vendors | HTTPS with keys from the worker environment. Adapter interfaces `SpeechToText` and `RuleModel`. | Vendors are replaceable, and keys never reach a client |
| Generated tests → existing flow | Worker calls `private.vaayu_create_test_case_draft`, which writes the same shape as `share_test_case_draft` with `origin = 'vaayu'` | Review, revisions, suites, companion and CI stay unchanged |
| AI tools → rules | Existing MCP function with new read tools | Same token, scope and audit |

## 5. End-to-end flows

### 5.1 Recording with narration → transcript (Phase 2)

```mermaid
sequenceDiagram
  actor T as Tester
  participant P as Side panel
  participant W as Service worker
  participant O as Offscreen document
  participant D as Dexie
  participant F as Edge Function vaayu
  participant S as Storage
  participant Q as Job queue
  participant K as Speech worker
  participant V as STT vendor

  T->>P: Start recording, Narrate on
  P->>W: NARRATION_START (sessionId)
  W->>O: create offscreen (USER_MEDIA) if absent, start
  O->>O: getUserMedia, MediaRecorder (opus), anchor = first sample epoch ms
  loop every 10 s
    O->>D: narrationChunks.put(seq, startedAt, blob)
  end
  T->>P: Stop
  P->>W: NARRATION_STOP, O flushes last chunk
  P->>F: create_upload (sessionId, chunk count, bytes)
  F->>F: check member, vaayu enabled, narration allowed, quota
  F-->>P: signed upload URLs
  P->>S: upload chunks (resumable, retried from Dexie)
  P->>F: start_job transcribe
  F->>Q: insert job (idempotency key = session + audio hash)
  K->>Q: claim job
  K->>S: read chunks
  K->>V: batch transcription with timestamps
  V-->>K: words / segments
  K->>K: offsets → absolute ms (anchor + offset), split utterances
  K->>Q: write transcript, job done; delete audio per retention
  P->>F: job_status → transcript
  P->>D: utterances, attachUtterance() to actions
```

### 5.2 Session → rules → Understanding Report (Phase 1 without voice, Phase 2 with it)

```mermaid
sequenceDiagram
  actor T as Tester
  participant P as Side panel
  participant F as Edge Function vaayu
  participant Q as Job queue
  participant K as Worker
  participant C as Claude API
  participant DB as Postgres
  actor R as Reviewer

  T->>P: Send to Vaayu (after Stop)
  P->>P: build dossier from Dexie, redact (existing redaction + shapes)
  P->>F: start_job extract (dossier upload ref, app id, feature)
  F->>Q: enqueue
  K->>Q: claim
  K->>DB: approved_rules for app and feature (slice)
  par 3 passes
    K->>C: cached prefix (instructions + schema + rule slice), dossier, structured output
  end
  K->>K: validate (Zod), merge, agreement, promotion policy, conflict diff
  K->>DB: private.vaayu_submit_candidates(job, rules, questions, conflicts)
  DB-->>R: Realtime: new items in Understanding Report
  R->>DB: review_rule(approve / edit / reject / ui_only)
  DB->>DB: new immutable version, activity log
```

### 5.3 Approved rules → tests → runs (Phases 1 and 3)

```mermaid
flowchart LR
  A["approved_rules view"] --> G{"Generate job"}
  G -->|"rule kind = field / transition / permission"| X["vaayu-core expanders<br/>boundary, pairwise, role matrix"]
  G -->|"positive scenario"| L["Claude writes steps<br/>from recorded steps + step library"]
  X --> L2["Claude writes titles and step text<br/>(values fixed by code)"]
  X -->|"unspecified cell"| Ask["SME item, no test"]
  L --> TC["Draft test cases<br/>origin = vaayu, rule links"]
  L2 --> TC
  L2 --> API["API tests<br/>Workbench definitions or Playwright request export"]
  TC --> Rev["Existing review → approved"]
  Rev --> Suites["Suites, companion, CI"]
  API --> Suites
```

### 5.4 Drift (Phases 2–3)

A new extraction compares each candidate with the approved current version of the same rule key (`kind + entity + field`
or `role + resource + action`). If they differ in an attribute, it writes a `rule_conflicts` row and leaves the rule as it is.
When the reviewer accepts the change, a new version is approved, the old one is superseded, and a trigger marks the
linked `rule_test_links` as stale. Review shows "regenerate" for those tests.

## 6. Deployment view

| Piece | Where | Notes |
| --- | --- | --- |
| Postgres, Storage, Edge Functions | The existing Supabase project (Tokyo) | New migrations and one new function |
| Worker | One managed container (the same provider as the Workbench workers), 1 vCPU / 1 GB to start, 1–3 replicas | Stateless. Scale by replica count. No inbound port. |
| Speech worker | One managed container, Python 3.12 slim plus ffmpeg. 2 vCPU / 4 GB if a local ONNX model is enabled, otherwise 1 vCPU / 1 GB. | Stateless. No inbound port. Model files cached on a volume. |
| Secrets | Worker: `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`. Speech worker: `SUPABASE_SERVICE_ROLE_KEY`, `ELEVENLABS_API_KEY` and/or `SARVAM_API_KEY`. | Each container holds only its own vendor keys. Never in the extension, console or repository. |
| Extension | Chrome Web Store. Phase 2 adds `offscreen` permission and two unlisted pages. | Store review and privacy policy update in the same release |
| Console | Existing static hosting | New pages behind feature id `vaayu` |

## 7. Trust boundaries and threat model

| Threat | Where | Mitigation |
| --- | --- | --- |
| Personal data or secrets reach a vendor | Dossier, audio | The dossier is built only from redacted data and body *shapes*. Narration is opt-in with consent. A vendor policy can force an India-hosted vendor. Audio is deleted after transcription. |
| Prompt injection from page text, error messages or narration | Extraction input | Output is only typed records that validate against a strict schema. Nothing the model writes is executed. Every rule waits for human approval, enforced in the database. Page text is passed as quoted data under a mid-conversation system note. |
| Cross-tenant leak through the service role | Worker | Writes go only through `private.vaayu_*` functions keyed by `job_id`. PGlite tests check that a job of workspace A cannot write into B. |
| Approving your own rules, or a tester approving | Review | `review_rule` copies the `review_test_case` checks: role, four-eyes, self-approval setting |
| Generation from unapproved rules | Generate job | Reads only `approved_rules` through `private.vaayu_rules_for_generation(job_id)`, and a trigger refuses `rule_test_links` to non-approved versions |
| Feature switch bypassed by an old extension | Edge Function | `vaayu_settings` is checked server-side on every call. The feature id only hides UI. |
| Cost runaway | Worker | Monthly job quota per workspace, a per-job token cap, a global kill switch, and a usage table |
| A false pass in generated tests | Runs | Expected values come from approved rule oracles. An AI never grades a run, and replay stays deterministic. |

## 8. Capacity and cost

Planning numbers for one **30-minute narrated session**. Claude prices are list prices cached on 2026-11-03, and STT
prices come from December 2026 aggregators. Check both before budgeting.

| Item | Estimate | Cost |
| --- | --- | --- |
| Transcript | about 4,500 words, about 7k tokens | STT batch: about $0.10 (Scribe) to $0.50 (Sarvam, about Rs 1.5/min) |
| Dossier (actions, checkpoints, API shapes, utterances) | 20k–40k tokens | — |
| Cached prefix (instructions, schemas, rule slice) | 10k–30k tokens, read from cache on passes 2 and 3 | Cache reads are about 0.1x the input price |
| Extraction, 3 passes on `claude-opus-5-5` ($4 / $20 per MTok) | about 120k input, about 15k output including thinking | about $0.50–0.80 |
| The same on `claude-haiku-5-5` ($0.10 / $0.50) | same tokens | about $0.02 |
| Generation per feature | 10k–30k in, 5k–10k out | about $0.15–0.30 on Opus 5.5 |

The default model is `claude-opus-5-5` for extraction and generation, because rule quality is the product.
`claude-haiku-5-5` handles cheap passes (labelling steps, normalising rule text). Phase 0 measures whether a cheaper
model or a lower effort holds the golden-set precision before anyone downgrades. Jobs that are not urgent, such as
nightly drift checks, use the Message Batches API at half price. A 30-minute session costs roughly **$0.60–1.30** in
total, which is within NFR-COST-01.

Throughput: one worker replica handles one job at a time per slot (2 slots to start). At about 3 minutes per
extraction, that is about 40 sessions an hour per replica. That is far above the expected beta load.
