# Integration plan

## 1. Phases at a glance

```mermaid
gantt
  dateFormat YYYY-MM-DD
  title Vaayu delivery (estimates, one team)
  section Phase 0
  Spikes S1-S9                     :p0, 2027-01-04, 3w
  section Phase T
  Tell mode                        :pt, after p0, 5w
  section Phase E1
  Visual checks                    :pe1, after pt, 3w
  section Phase 1
  Rules from what is captured      :p1, after pe1, 6w
  section Phase 2
  Narration                        :p2, after p1, 6w
  section Phase 3
  Multi-layer generation           :p3, after p2, 6w
  section Phase E2
  Rule-guided exploration          :pe2, after p3, 3w
  section Phase 4
  Only on measured need            :p4, after pe2, 4w
```

The order is **0 → T → E1 → 1 → 2 → 3 → E2 → 4**. Phases T, E1 and E2 (speak and it happens, visual and
rule-guided exploration) are described in [voice driving and exploration](./09-voice-driving-and-exploration.md#6-delivery).
Because T and E1 come first, the speech worker and the copied Agent-vayu code (spike S7) are needed from Phase T,
not Phase 2.

Every phase ends with a gate. If the gate's numbers are not met, stop or redesign before starting the next phase.

| Phase | Outcome for customers | Gate to continue |
| --- | --- | --- |
| 0 Spikes | None (internal) | Microphone pattern works on current stable Chrome. A vendor wins on the Hinglish set. The baseline precision and recall per channel are known. |
| 1 Rules from capture | Send a recording and get an Understanding Report of API and UI rules. Approved rules become positive test drafts. | SME correction rate measured on 20 or more real sessions, with `observed_api` precision ≥ 0.85 before review |
| 2 Narration | Talk while recording. Stated rules, questions and conflicts. | Stated-rule recall after review prompts ≥ 0.75. Hinglish WER ≤ 15% on the in-house set. |
| 3 Multi-layer generation | Boundary, pairwise and role matrix tests with deny oracles. API tests. Staleness. | ≥ 70% of generated negative and role tests accepted by SMEs without edits |
| 4 On measured need | De-duplication search, on-device STT tier, bring-your-own-key | Only when a metric or a customer asks for it |

## 2. Phase details

### Phase 0: spikes (2–3 weeks)

| Spike | Question | Done when | Feeds |
| --- | --- | --- | --- |
| S1 | Does the permission-tab plus offscreen `USER_MEDIA` pattern work on current stable Chrome? Does capture survive side panel close, tab switch and a forced service worker stop? Can the offscreen page write to Dexie? | A throwaway build records 30 minutes with all three interruptions and loses no chunk | ADR-V05, NFR-REL-01 |
| S2 | Does `SpeechRecognition` work inside an offscreen document? Is there an on-device `hi-IN` pack? | Yes or no, with a Chrome version | VY-CAP-07 |
| S3 | Which STT vendor handles our Hinglish? | 30 minutes of real tester narration (UI words such as folder, dropdown, toast) transcribed by Scribe and by Sarvam batch. Measured: WER, word timestamp availability and accuracy (±300 ms), cost, data residency. | ADR-V04 vendor choice |
| S4 | What are baseline precision and recall per provenance channel? | 5–10 real sessions hand-labelled with their rules. One extraction prompt run over them. Precision and recall reported for `observed_api`, `stated`, `inferred`. | Gates, golden set for CI evaluation |
| S5 | Can API evidence capture run cheaply and safely? | Prototype on 5 real apps. p95 added main-thread time, failures on CSP-strict or bot-guarded sites, size of shapes | ADR-V10, NFR-PERF-01 |
| S6 | Worker hosting with the Postgres queue, shared with Workbench | One container claims, heartbeats and retries jobs against the local Supabase | ADR-V03 |
| S7 | Is Agent-vayu's `audio` package safe and sound to copy? | Copied files read in full, their tests pass on Linux without desktop dependencies, security review of vendor calls and model downloads, model-file licences confirmed, Hindi quality of local models measured on the S3 set | ADR-V14, [reuse plan](./08-agent-vayu-reuse.md) |

### Phase 1: rules from what is already captured (about 6 weeks)

| Area | Deliverable |
| --- | --- |
| Packages | `vaayu-contracts` v1, `vaayu-core` (urlTemplate, bodyShape, ruleKey, promotionPolicy, mergeCandidates, conflictDiff) |
| Extension | API evidence capture while recording. Dexie v12 `apiObservations`. Dossier builder. "Send to Vaayu" after Stop (behind feature id `vaayu`). |
| Supabase | Migration `vaayu_rules` (apps, rules, versions, evidence, reviews, settings, jobs, usage, functions, `approved_rules`). Edge Function `vaayu` (`start_job`, `job_status`, `create_upload`). PGlite tests. |
| Worker | Queue loop, `extract` pipeline (a single pass is acceptable in Phase 1), `generate` for positive scenarios only |
| Console | Understanding Report (rules, evidence, decisions, add rule), Settings → Vaayu |
| Docs | `docs/architecture.md`, `docs/supabase-backend.md`, `docs/feature-access.md`, privacy policy (Claude as sub-processor) |

### Phase 2: narration (about 6 weeks)

| Area | Deliverable |
| --- | --- |
| Extension | `offscreen` permission. Permission page, offscreen recorder, consent, Narrate toggle, utterances on the timeline with drag-to-reattach, optional captions. |
| Supabase | Migration `vaayu_narration` (narrations, utterances, questions and conflicts in use, retention for audio) |
| Speech worker | `services/vaayu-speech`: copy Agent-vayu's `audio` package unchanged first, then tuning T1–T8 (timestamps, Scribe and Sarvam adapters, webm input, VAD splitting, policy, Linux image, tests). The S3 winner is the default, with a second adapter as fallback. |
| Worker | `extract` with 3 passes, questions and conflicts |
| Console | Questions and Conflicts tabs, bulk approve for fully agreed stated or error-backed rules, usage view |
| Store | `docs/store/permissions.md` (offscreen and microphone justification), store listing, privacy policy (STT vendor, retention), data categories in the developer dashboard |

### Phase 3: multi-layer generation (about 6 weeks)

| Area | Deliverable |
| --- | --- |
| Packages | `vaayu-core/expand`: boundary, pairwise, roleMatrix, with property tests |
| Supabase | Migration `vaayu_generation` (`rule_test_links` with the stale trigger, the oracle requirement on permission rules) |
| Worker | `generate` for boundary, pairwise and role cases. Value-tamper check. API test output. |
| Console | Role matrix screen. Stale markers and Regenerate in test cases. Access-control findings (UI hides, API accepts). |
| Integrations | MCP `list_rules` and `get_rule`. Workbench definitions when Workbench R1 is live, otherwise a Playwright `request` export. |

### Phase 4: only on measured need

- pgvector for "is this the same as rule 42?" and for transcript search, when duplicate candidates exceed 10% of the review load.
- On-device STT *in the browser* (Whisper or Tara in the offscreen document), when a customer will not send audio even to
  our own servers. The "no third-party" tier, a local ONNX model inside `vaayu-speech`, comes with the reused code in Phase 2.
- Workspace bring-your-own-key for Claude or STT, stored encrypted like the Jira tokens.

**Out of the roadmap:** screen agents (Freefall, Skydive). Revisit only under the ADR-V02 trigger.

## 3. End-to-end walkthrough: "Folders" in a document app

This is how one real flow passes through every block. It ties together UC-1, UC-2, UC-4, UC-5, UC-6, UC-7 and UC-9.

| # | What happens | Block | Data produced |
| --- | --- | --- | --- |
| 1 | Asha, an SME, opens Record, switches **Narrate** on and accepts consent once | Extension panel | Consent record. Mic permission through the permission tab. |
| 2 | She creates folder "Q4", then tries "Q4" again, and says: *"Same naam ka folder allowed nahi hai, aur viewer delete nahi kar sakta."* | Content script, offscreen document | Actions `click New`, `type name`, `click Save` ×2. API observations `POST /folders → 201`, `POST /folders → 409 "Folder name already exists"`. Audio chunks in Dexie. |
| 3 | She logs in as a viewer (tags the session "viewer"): the Delete button is hidden | Content script | `ui_state hidden` evidence |
| 4 | Stop. The panel uploads audio, then asks for transcription | Panel, Edge Function, worker, STT | Utterance `12:04:31.2–12:04:36.0` attached to the second `click Save` and the 409 |
| 5 | Send to Vaayu | Panel (dossier), worker (extract ×3) | Candidates: `field:folder.name unique{parent}` (stated + error, 3/3, goes to review); `field:folder.name maxLength` (2 passes say 64, 1 says 100, becomes a **question**); `perm:viewer:folder:delete deny` (stated + ui_state, goes to review, oracle missing) |
| 6 | Ravi, a reviewer, opens the Understanding Report. He approves "unique per parent", answers the question with 64 and edits the permission rule to add the oracle `denyStatus [403]` before approving. He adds "editor can rename but not delete" by hand. | Console, `review_rule`, `answer_rule_question`, `add_rule` | Approved versions v1 with evidence. Activity log. |
| 7 | Generate for feature "Folders" | Worker (generate) | Boundary cases for `name` (empty, 1, 64, 65, duplicate). Role matrix 3 roles × 3 actions: 4 approved cells, 5 **unspecified** cells (questions, no tests). UI drafts with `origin = vaayu`. API cases. |
| 8 | Ravi bulk-authorizes the drafts whose expected results come from approved oracles. He opens the two "Needs review" drafts one by one. | Existing review | Approved test cases linked to rule versions |
| 9 | He adds them to the automation suite "Folders". CI runs them nightly through `ci-suites`. | Existing suites, companion, CI | Runs and reports as today |
| 10 | Two weeks later a new recording shows the 409 is gone (duplicates now allowed in a different parent only) | Worker (extract) | **Conflict** against `unique{parent}` v1 |
| 11 | Ravi accepts the change | `resolve_rule_conflict`, then `review_rule` | v2 approved, v1 superseded, linked tests **stale**, Regenerate offered |

## 4. Rollout

| Step | Who | Switches |
| --- | --- | --- |
| Internal dogfood | Bhramastra's own workspace | `vaayu_settings.enabled` on for one workspace, feature `vaayu` on |
| Closed beta | 3–5 design-partner workspaces, chosen for Hinglish narration and role-heavy apps | Per workspace. Monthly quota set low. |
| Open beta | Any workspace on request | Default off, and an admin switches it on |
| General availability | All | Default on for new workspaces, if the Phase 3 gate passed |

A global kill switch (`private.vaayu_global.enabled`) stops new jobs. In-flight jobs finish or time out. Extension
and console builds ship from the same commit as the migrations, as feature access already requires. Every migration
PR says it must be applied before merging.

## 5. Test strategy

| Level | What | Tool | Blocking in CI |
| --- | --- | --- | --- |
| Unit | Everything in `vaayu-core` (alignment, URL templates, shapes, promotion, merge, conflict, expanders, including property tests for pairwise coverage and matrix completeness). Dossier redaction. Narration state machine. | Vitest | Yes |
| Contract | Zod fixtures shared by extension, worker and console. Version negotiation. | Vitest | Yes |
| Database | RLS, review rules, gate view, immutability, stale trigger, job claim and tenant scope | PGlite (`supabase/tests/`) | Yes |
| Worker integration | Pipelines against fake STT and fake Claude adapters that replay recorded responses. Retries, heartbeats, idempotency. | Vitest (node) | Yes |
| Architecture | The worker imports only `vaayu-*` packages. Web layers unchanged. | Vitest | Yes |
| Extension E2E | Recording with API capture on a fixture app. Narration with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`. Service worker forced stop mid-recording. | Playwright | Yes (fake adapters) |
| Backend E2E | Send to Vaayu, then Understanding Report, approve, generate, draft appears in Review | Playwright backend (Docker) | Yes |
| Quality evaluation | Golden set from S4 (grows each phase): precision and recall per channel, question rate, negative-test acceptance on labelled cases. Runs against the real Claude API. | Node script, nightly | No (it reports a trend and alerts on a drop over 5 points) |

## 6. Operations

| Concern | Plan |
| --- | --- |
| Observability | Job states and durations in `private.vaayu_jobs`. Tokens, cached tokens, audio seconds and cost in `private.vaayu_usage`. Worker logs as JSON lines without dossier content. An admin console usage card. |
| Alerts | Failed jobs over 10% in 1 hour. Queue age over 15 minutes. Cost per workspace over its monthly quota. A cache read ratio near zero, which means the prompt prefix broke. |
| Vendor outage | Retries with backoff, then a fallback STT adapter (if the policy allows it). Claude uses server-side refusal fallback, and outages retry. Audio stays in Dexie until transcription succeeds. |
| Retention | Audio: `audio_retention_days` (default 0 after success). Dossiers and API observations: `keep_recording_days`. Rules and reviews: kept until deleted. Usage: `keep_log_days`. All files go through `private.storage_trash` and `purge-storage`. |
| Secrets rotation | Worker env only. Rotate without a client release. |
| Runbook | Kill switch, re-run a job, purge a workspace's Vaayu data, swap the STT vendor |

## 7. Outcomes and how they are measured

The report names two numbers that decide whether to continue past Phase 1. Neither has been published anywhere,
so Bhramastra will be the first to measure them.

| Metric | Definition | First target (set properly after Phase 0) | Measured from |
| --- | --- | --- | --- |
| **SME correction rate per rule** | Share of `in_review` rules that are edited or rejected | ≤ 30% for `observed_api`, ≤ 40% for `stated` | `rule_reviews` |
| **Accepted-without-edit share of negative and role tests** | Generated negative and role drafts approved without changes | ≥ 70% | Test case revisions with `origin = vaayu` |
| Precision before review, by channel | Correct candidates out of all candidates (golden set) | `observed_api` ≥ 0.85, `stated` ≥ 0.75 | Nightly evaluation |
| Recall of stated rules after review | Golden-set rules found by Vaayu or added in "What did I miss?" | ≥ 0.75 | Nightly evaluation, beta interviews |
| Review time per rule | Median seconds from opening a card to a decision | ≤ 30 s | Console timing events |
| Stop to report | p90 minutes for a 30-minute session | ≤ 10 min | Job timestamps |
| Cost per narrated 30-minute session | Vendor cost | ≤ $1.50 | `private.vaayu_usage` |
| Coverage gained | Negative and role tests per feature before and after Vaayu | Teams report it in beta | Suites |
| Access-control findings | Confirmed "UI hides, API accepts" findings | Tracked, no target | Findings list |

**Expected business outcomes:** a differentiated feature (no product found ships the reviewed rule loop); role and
negative coverage that teams do not write by hand today; tests tied to what the product *should* do, which answers the
"tests tied to today's implementation" complaint; and a rule store that other tools (MCP) can read.

## 8. Risks

| Risk | Likelihood | Impact | Response |
| --- | --- | --- | --- |
| Extraction precision too low on real apps | Medium | High | Phase 1 gate. Start with the `observed_api` channel, where evidence is strongest. Use questions rather than guesses. |
| SMEs do not review | Medium | High | Short cards, one-click evidence, bulk approve for fully agreed rules, review time as a metric |
| Chrome changes the offscreen or microphone behaviour | Low–medium | Medium | Spike S1 on current stable. Phase 1 needs no microphone. Keep the narration code isolated. |
| Hinglish STT quality | Medium | Medium | Spike S3. Two adapters. The tester can edit utterance text. |
| API capture breaks a page | Low | High | Patch only while recording, never throw, skip bot-guarded hosts, a kill switch per origin |
| Privacy objection to sending sessions to Claude | Medium | Medium | Shapes not values, redaction, a policy and consent screen, a bring-your-own-key option later |
| A competitor (mabl, ContextQA) adds "suggest instruction from session" | Medium | Medium | Compete on provenance, evidence, deterministic generation and the matrix, not on voice |
| Workbench slips, so API tests have no engine | Medium | Low | Playwright `request` export as a fallback (VY-GEN-06) |
