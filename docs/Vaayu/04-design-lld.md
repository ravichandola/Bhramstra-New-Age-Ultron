# Low-level design

## 1. Repository layout

```text
packages/
  vaayu-contracts/          Zod schemas + types, no runtime deps besides zod
    src/{evidence,rule,utterance,observation,job,question,conflict,version}.ts
  vaayu-core/               pure functions, 100% unit-tested
    src/align/              clock anchors, attachUtterance
    src/capture/            urlTemplate, bodyShape, enumSample
    src/rules/              promotionPolicy, mergeCandidates, agreement, ruleKey, conflictDiff
    src/expand/             boundary, pairwise, roleMatrix
services/
  vaayu-worker/             Node 22, own package.json + Dockerfile
    src/queue/              claim, heartbeat, retry
    src/pipelines/          transcribe.ts, extract.ts, generate.ts
    src/adapters/           stt/{scribe,sarvam}.ts, llm/claude.ts, supabase.ts
    src/__tests__/architecture.test.ts   imports only vaayu-* packages and npm
  vaayu-speech/             Python 3.12, own pyproject.toml + Dockerfile (ffmpeg)
    LICENSE, VENDORED.md    MIT notice; upstream Agent-vayu/Freefall commit + every local change
    src/vaayu_speech/audio/ copied from Agent-vayu src/freefall/audio (stt, local_speech, vad, utterance, sources)
    src/vaayu_speech/{queue,storage,policy,redact,contract}.py
    tests/                  copied audio tests + new tests (timestamps, Scribe, Sarvam, webm input, policy)
src/
  vaayu/                    narration controller, upload client, dossier builder
  collector/networkTracker.ts   extended: API evidence (recording only)
  entrypoints/offscreen/    narration recorder (Phase 2)
  entrypoints/mic-permission/   one-time permission page (Phase 2)
  features/vaayu/           panel UI: narrate toggle, consent, utterances, Send to Vaayu
web/src/
  domain/rules/             rule display, matrix building (pure)
  application/rules/        use cases: review, answer, resolve
  infrastructure/rules/     supabase RPC adapters
  features/understanding/   Understanding Report, matrix, conflicts, settings
supabase/
  migrations/<next>_vaayu_rules.sql      Phase 1
  migrations/<next>_vaayu_narration.sql  Phase 2
  migrations/<next>_vaayu_generation.sql Phase 3
  functions/vaayu/index.ts
  tests/vaayu*.test.ts                   PGlite
```

Migration timestamps continue after `20261223100000`. Merged migrations are never edited.

## 2. Contracts

```ts
// packages/vaayu-contracts/src/version.ts
export const CONTRACT_VERSION = '1.0.0';

// evidence.ts
export type EvidenceRef =
  | { kind: 'action'; sessionId: string; actionId: string; at: number }
  | { kind: 'api'; sessionId: string; observationId: string; at: number }
  | { kind: 'error'; sessionId: string; observationId: string; at: number; text: string } // redacted
  | { kind: 'utterance'; sessionId: string; utteranceId: string; startMs: number; endMs: number }
  | { kind: 'ui_state'; sessionId: string; actionId: string; state: 'hidden' | 'disabled' | 'error_shown' }
  | { kind: 'reviewer'; userId: string; at: number };           // added by hand in review

export type Provenance = 'stated' | 'observed_api' | 'observed_ui' | 'inferred';

// rule.ts — LLM output and stored body share this union
export type RuleBody =
  | { kind: 'field_constraint'; entity: string; field: string;
      required?: boolean; type?: 'string' | 'number' | 'boolean' | 'date' | 'enum';
      minLength?: number; maxLength?: number; min?: number; max?: number;
      pattern?: string; enumValues?: string[]; unique?: { scope: string[] } }
  | { kind: 'state_transition'; entity: string; from: string; to: string; action: string; guard?: string }
  | { kind: 'permission'; role: string; resource: string; action: string; effect: 'allow' | 'deny';
      oracle: { denyStatus?: number[]; denyUi?: 'hidden' | 'disabled' | 'error' } }
  | { kind: 'workflow'; name: string; steps: string[]; mustPrecede?: [string, string][] }
  | { kind: 'free_text' };                                     // reviewable, never expanded

export interface RuleCandidate {
  key: string;                       // ruleKey(body): e.g. "field:folder.name", "perm:viewer:folder:delete"
  statement: string;                 // one plain sentence for the SME
  body: RuleBody;
  scope: { feature?: string; role?: string; tenant?: string; environment?: string };
  provenance: Provenance[];
  evidence: EvidenceRef[];           // min 1, validated
  agreement?: { agreed: number; passes: number };
}

export interface Question { key: string; text: string; options?: string[]; evidence: EvidenceRef[] }
export interface Conflict { ruleId: string; version: number; candidate: RuleCandidate; diff: string[] }

// job.ts
export type JobKind = 'transcribe' | 'extract' | 'generate';
export interface JobEnvelope<P> { contractVersion: string; kind: JobKind; idempotencyKey: string; payload: P }
```

Each type has a Zod schema next to it. The worker builds its JSON schema for Claude structured output from the
same Zod schema, so the model, the database functions and the console share one definition.

## 3. Database

### 3.1 Tables

All tables have `workspace_id`, `created_by`, `created_at`, `updated_at`, `deleted_at`, as with the existing shared tables.

| Table | Key columns | Notes |
| --- | --- | --- |
| `apps` | `id`, `name`, `origins text[]` | Groups environments that are the same product. Created on the first Send to Vaayu from an origin. |
| `app_rules` | `id`, `app_id`, `key`, `current_version`, `status` | One row per rule key per app |
| `app_rule_versions` | `rule_id`, `version`, `statement`, `body jsonb`, `scope jsonb`, `provenance text[]`, `status`, `agreement jsonb`, `app_build`, `source_session_ids text[]`, `superseded_by`, `decided_by`, `decided_at` | **Immutable** once approved: an update trigger refuses changes except `superseded_by` |
| `rule_evidence` | `rule_id`, `version`, `ref jsonb` | One row per evidence link |
| `rule_questions` | `id`, `app_id`, `key`, `text`, `options jsonb`, `evidence jsonb`, `status`, `answer` | |
| `rule_conflicts` | `id`, `rule_id`, `version`, `candidate jsonb`, `diff text[]`, `status` | |
| `rule_reviews` | `rule_id`, `version`, `decision`, `comment`, `actor`, `at` | Every decision, like `test_case_reviews` |
| `rule_test_links` | `test_case_id`, `rule_id`, `version`, `stale bool` | Trigger refuses links to non-approved versions |
| `api_observations` | `id`, `session_ref`, `at`, `method`, `url_template`, `status`, `req_shape jsonb`, `res_shape jsonb`, `error_text` | Uploaded with the dossier. Follows `keep_recording_days`. |
| `narrations` | `id`, `session_ref`, `audio_path`, `status`, `stt_vendor`, `duration_ms` | Phase 2 |
| `transcript_utterances` | `narration_id`, `id`, `start_ms`, `end_ms`, `text`, `words jsonb`, `attached_action_ids text[]` | Phase 2 |
| `vaayu_settings` | `workspace_id` PK, `enabled`, `narration_allowed`, `stt_policy` (`any` \| `india_only` \| `on_device_only`), `audio_retention_days`, `monthly_job_quota` | Owner and admin write through `set_vaayu_settings` |
| `private.vaayu_jobs` | `id`, `workspace_id`, `kind`, `payload jsonb`, `idempotency_key` unique, `state`, `attempts`, `run_after`, `heartbeat_at`, `error`, `result jsonb` | No client grants |
| `private.vaayu_usage` | `job_id`, `workspace_id`, `vendor`, `model`, `input_tokens`, `cached_tokens`, `output_tokens`, `audio_seconds`, `cost_usd` | |

### 3.2 Status machine of a rule version

```mermaid
stateDiagram-v2
  [*] --> unverified: weak evidence
  [*] --> in_review: stated, error-backed, 2+ sessions, or added by reviewer
  unverified --> in_review: more evidence or reviewer asks
  in_review --> approved: review_rule approve (enough approvals)
  in_review --> rejected: reject
  in_review --> ui_only: "UI only, not a rule"
  approved --> superseded: newer version approved
  rejected --> in_review: new evidence
```

### 3.3 Functions (all `security definer`, logged in the activity log)

| Function | Caller | Checks |
| --- | --- | --- |
| `request_vaayu_job(kind, payload)` | Edge Function as the user | Member of the workspace, `vaayu_settings.enabled`, quota, narration policy for `transcribe` |
| `private.vaayu_claim_job(worker_id)` | Worker (service role) | `update … where id = (select id … for update skip locked limit 1) returning *` |
| `private.vaayu_submit_candidates(job_id, candidates, questions, conflicts)` | Worker | Derives `workspace_id` and `app_id` from the job, validates the shapes, applies the promotion status, never touches approved versions |
| `review_rule(rule_id, version, decision, edited_body, comment)` | Reviewer | Role in (owner, admin, reviewer), self-approval and approvals-needed taken from the existing review rules, permission rules need an oracle |
| `add_rule(app_id, statement, body, scope)` | Reviewer | Creates version 1 in `in_review` with `reviewer` evidence |
| `answer_rule_question(id, answer)`, `resolve_rule_conflict(id, accept)` | Reviewer | Accepting a conflict creates a new version in `in_review` |
| `private.vaayu_rules_for_generation(job_id)` | Worker | Returns only `approved_rules` of the job's app and features |
| `private.vaayu_create_test_case_draft(job_id, case, rule_links)` | Worker | Writes the draft shape used by `share_test_case_draft`, `origin = 'vaayu'`, and the links |

```sql
create view approved_rules with (security_invoker = true) as
  select r.app_id, v.*
  from app_rules r
  join app_rule_versions v on v.rule_id = r.id and v.version = r.current_version
  where v.status = 'approved' and v.superseded_by is null and r.deleted_at is null;
```

The RLS policies follow the existing tables: members read the rows of their workspace, and no table takes direct
writes from clients. All changes go through the functions above.

### 3.4 PGlite tests (`supabase/tests/vaayuRules.test.ts`, `vaayuJobs.test.ts`)

- A non-member reads nothing. A tester cannot approve. An author cannot approve their own rule when self-approval is off.
- A permission rule without an oracle cannot be approved.
- An approved version cannot be updated, and a new approval supersedes the old one and marks its test links stale.
- `vaayu_rules_for_generation` never returns `unverified`, `in_review`, `rejected` or `ui_only` rows.
- A job of workspace A cannot submit candidates into workspace B. Two workers never claim the same job.
- `request_vaayu_job('transcribe', …)` fails with `narration_disabled` when the policy says so.

## 4. Extension

### 4.1 API evidence capture (Phase 1)

The existing MAIN-world `installNetworkTracker` keeps its start and end events. A second mode, switched on by the
content script only while a recording runs (the same pattern as `listenForPageHooks`), adds detail:

1. When a fetch or XHR starts, record the method, the URL (origin must be in the capture binding's allowed origins) and
   the time.
2. When it ends, record the status. For `application/json` up to 64 KB, `response.clone()` is parsed off the main
   path (in `queueMicrotask` after the page's own promise resolves). Request bodies are read from the `fetch` init
   or the `XHR.send` argument when they are strings.
3. `bodyShape(json)` (in `vaayu-core`) returns keys, types, string lengths and array lengths. `enumSample` keeps a value
   only when it is a short string, passes `redactForUpload`, and its key looks like an enum (`status`, `type`,
   `role`, `state`, `kind`).
4. For status ≥ 400, keep `message`/`error`/`detail` text after redaction (up to 300 characters).
5. `urlTemplate()` replaces numeric, UUID and long-hex path segments with `{id}` and drops the query.
6. The event crosses to the content script as today (DOM `CustomEvent`, string payload). The service worker queues it
   with the recording's events. The panel stores it in Dexie `apiObservations` with `actionId` = last action before `at`.

Raw values never leave the page world unredacted. Bot-guarded hosts are untouched.

### 4.2 Narration (Phase 2)

```mermaid
stateDiagram-v2
  [*] --> Off
  Off --> NeedsPermission: Narrate on, no mic permission
  NeedsPermission --> Ready: mic-permission tab granted
  Off --> Ready: permission already granted, consent given
  Ready --> Capturing: recording starts
  Capturing --> Paused: recording paused
  Paused --> Capturing: resumed (new anchor)
  Capturing --> Finalizing: recording stopped
  Finalizing --> Uploaded: all chunks uploaded
  Uploaded --> Transcribed: job done
  Uploaded --> Failed: job failed (retry from Dexie)
  Failed --> Uploaded: retry
```

| Part | Detail |
| --- | --- |
| Permission page | `src/entrypoints/mic-permission/index.html` (unlisted). Calls `getUserMedia({audio:true})`, stops the tracks, reports the result, and closes. Opened once from the panel. |
| Offscreen document | Created by the service worker with reason `USER_MEDIA`. It records with `MediaRecorder` (`audio/webm;codecs=opus`, 10 s timeslice). It writes chunks **directly to Dexie** (offscreen pages are extension pages and can use IndexedDB), so a stopped service worker loses nothing. Only one offscreen document is allowed per extension, so it is shared with any later offscreen use through a `reason` multiplexer. |
| Anchor | `anchorEpochMs = performance.timeOrigin + performance.now()` at the first `dataavailable`, minus the chunk duration. A new anchor is taken on each resume. Stored as `[(audioOffsetMs, epochMs)]`. |
| Messages | `BHRAMASTRA_NARRATION_{START,PAUSE,RESUME,STOP,STATUS}` between panel, service worker and offscreen. The `BHRAMASTRA_*` family is kept. |
| Dexie v12 | `narrationChunks(id, sessionId, seq, startedAt, durationMs, blob, uploadedAt)`, `utterances(id, sessionId, startMs, endMs, text, words, attachedActionIds, source)`, `apiObservations(id, sessionId, at, method, urlTemplate, status, reqShape, resShape, errorText, actionId)` |
| Consent | First use shows: what is recorded, the STT vendor by name, retention, and an off switch. Stored per person, plus `vaayu_settings.narration_allowed` from the server. |
| Live captions | Optional Web Speech preview (`processLocally` when available), marked "preview". Never stored as the transcript. |

### 4.3 Dossier builder (`src/vaayu/dossier.ts`)

Input: one stopped session from Dexie. Output: a `SessionDossier` (contracts) uploaded to
`workspace/<id>/vaayu/dossiers/<session>.json`.

- Actions and checkpoints in the existing step format, with typed values replaced by variable names (`redactForUpload`).
- API observations (shapes only), utterances with their attached actions, page names, roles if the tester tagged
  the session ("recorded as: viewer").
- Size cap: 200 KB. Larger sessions are split by page into several extraction jobs.

## 5. Worker

### 5.1 Job loop

```text
loop:
  job = claim_job(worker_id)                    # or wait on LISTEN vaayu_jobs, 30 s max
  if none: continue
  heartbeat every 20 s; job reclaimed if heartbeat older than 2 min
  check contractVersion major == ours, else fail(non_retryable)
  run pipeline(job.kind) with per-job token cap
  on success: write result, usage; state = done
  on retryable error (429, 5xx, timeout): attempts++, run_after = now + 2^attempts min (max 5)
  on non-retryable: state = failed, error code for the UI
```

### 5.2 Transcribe (in `vaayu-speech`)

This pipeline runs in the Python speech worker, built from Agent-vayu's `audio` package
([reuse plan](./08-agent-vayu-reuse.md)). It uses the same queue loop as §5.1 but claims only `kind = 'transcribe'`.

1. Read chunks from Storage in sequence order. ffmpeg decodes webm/opus to 16 kHz mono PCM16 (tuning T4).
2. `EnergyVAD` splits the audio into utterances of at most 30 s. `heard_speech` drops silent ones before any vendor
   call (T5).
3. The reused `egress.check`, tuned to read `vaayu_settings.stt_policy`, picks the adapter: `india_only` → Sarvam batch,
   `on_device_only` → local ONNX model (`whisper:turbo` or whichever S3 picks), and `any` → the S3 default (T6).
   Adapters return `Transcript { text, segments: {text,startMs,endMs}[], words?: {text,startMs,endMs}[] }` (T1). When a
   vendor gives no timestamps, the VAD utterance boundaries become the segment times. `clean_transcript` removes
   noise tags.
4. `to_absolute(anchors, offset_ms)` (a Python twin of the `vaayu-core` function, tested against the same fixture
   file) maps every offset to epoch ms. Utterances split on punctuation or on gaps over 700 ms.
5. Validate the result against the JSON Schema exported from `vaayu-contracts`, then write `narrations` and
   `transcript_utterances`. Delete the audio when `audio_retention_days = 0`. Otherwise queue it in
   `private.storage_trash` with a due date.

### 5.3 Extract

1. Load the dossier and the `approved_rules` slice for the app and the features in the dossier.
2. Build the request. The order is fixed so that caching works:
   - `system`: frozen instructions (the rule kinds, provenance rules, "a disabled button is not a permission rule",
     "one example is an instance, not a rule", "every rule needs evidence ids from the dossier"), with `cache_control`.
   - First user block: the approved rule slice, sorted by rule key, with `cache_control`.
   - Second user block: the dossier (page text quoted as data).
   - A mid-conversation system message naming the pass variant: *API-first*, *narration-first* or *workflow-first*.
     Current models reject sampling parameters, so variety comes from prompt variants, placed after the cached
     prefix.
3. Model `claude-opus-5-5`, adaptive thinking, `output_config.effort: "high"`, structured output
   (`output_config.format` with the JSON schema made from the Zod schema), streaming, server-side refusal fallback
   (`fallbacks: "default"`). Check `stop_reason` before reading output.
4. Validate each pass with Zod and drop items with unknown evidence ids.
5. `mergeCandidates(passes)` groups by `ruleKey`. When all body attributes match, it records `agreement = passes/passes`.
   When attributes differ, it becomes a **Question** listing the options. When it appears in only one of three passes, it is
   kept as `unverified` with `agreement 1/3`.
6. `promotionPolicy(candidate, history)` sets the first status: `in_review` if provenance has `stated`, if evidence has an `error`
   ref, or if the key was seen in 2 or more sessions with different values. Otherwise `unverified`.
7. `conflictDiff(candidate, approved)` turns any difference against an approved version into a Conflict.
8. Call `vaayu_submit_candidates`. Record usage from `response.usage` (including `cache_read_input_tokens`).

### 5.4 Generate

1. `vaayu_rules_for_generation(job_id)`.
2. Deterministic expansion in `vaayu-core`:
   - `boundary(field_constraint)` gives cases for min−1, min, max, max+1, empty, wrong type, duplicate (if `unique`). Each case
     carries `expected: 'accept' | 'reject'` and the reject oracle (status from observed error evidence, or 422/400 as
     the rule states).
   - `pairwise(params)` builds an all-pairs covering array (greedy IPOG) for 3 or more independent parameters.
   - `roleMatrix(roles, resources, actions, permissionRules)` returns every cell as `allow`, `deny` or `unspecified`.
     Unspecified cells become SME questions and never become tests.
3. Claude writes titles, step text and expected results for each case, reusing recorded steps and the step library.
   It may not change values or expectations: the worker compares them after generation and drops any case it changed.
4. Output:
   - UI cases go to `vaayu_create_test_case_draft` (review as usual, Bulk authorize allowed when the expected result
     comes from an approved oracle).
   - API cases go to Workbench definitions (when the Workbench R1 engine is live) or to a Playwright `request` spec file
     attached to the job for download.
   - Every case writes `rule_test_links`.

## 6. Admin Console

| Screen | Content |
| --- | --- |
| **Understanding Report** (`#/understanding/<app>`) | Rules by feature. Each card shows statement, status, provenance chips, agreement (for example 3/3) and an evidence list. Clicking a piece of evidence opens the recording timeline at that action, the request shape, the error text or the transcript span. Actions: Approve, Edit & approve, Reject, UI only, Needs evidence. "What did I miss?" adds a rule. |
| **Questions** | One card per disagreement, with options, evidence, free text answer |
| **Conflicts** | Old against new, with the diff and the sessions behind each. Accept makes a new version. Keep leaves the rule as it is. |
| **Role matrix** | Grid of roles × resources × actions. Cells show allow, deny or unspecified, coloured with existing tokens (`var(--success)`, `var(--danger)`, `var(--warning)`). Clicking a cell opens its rule or creates a question. |
| **Settings → Vaayu** | Switches from `vaayu_settings`, usage this month, the vendor in use |

Layering follows the existing rule: the domain (`buildMatrix`, `groupByFeature`) is pure, the application calls ports,
the infrastructure wraps RPC, and the features render with `@bhramastra/ui` components only.

## 7. Error codes shown to users

| Code | Where | Message |
| --- | --- | --- |
| `vaayu_disabled` | Edge Function | "Vaayu is switched off for this workspace." |
| `narration_disabled` | Edge Function | "Your workspace does not allow narration. The recording was kept without audio." |
| `quota_exceeded` | Edge Function | "This month's Vaayu limit is reached. Ask an admin." |
| `contract_mismatch` | Edge Function or worker | "Update the extension to use Vaayu." |
| `stt_failed` | Worker | "Transcription failed. Audio is still on this computer. Retry." |
| `extract_invalid` | Worker | "Vaayu could not read this session. Nothing was changed." |
