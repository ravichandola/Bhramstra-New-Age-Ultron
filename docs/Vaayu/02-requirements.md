# Requirements and use cases

## 1. Personas

| Persona | Wants | Where they work |
| --- | --- | --- |
| **SME or tester** | Show a flow once, explain it in their own words (Hinglish is fine), get on with the day | Extension side panel |
| **Reviewer or test lead** | Correct what the AI understood in minutes, not read hundreds of tests | Admin Console: Understanding Report |
| **QA engineer** | Negative, boundary and role tests nobody had time to write, each tied to a rule | Console, test case review, suites |
| **Workspace admin** | Control narration, consent, retention, vendors and cost | Console: Features, Vaayu settings |
| **Developer or AI tool** | Read the approved rules of an app (for example from Claude or Cursor) | Existing `mcp` connector |

## 2. Use cases

Each use case comes from the report and research notes. "Phase" says when it ships ([integration plan](./05-integration-plan.md)).

| ID | Use case | Phase | Source |
| --- | --- | --- | --- |
| UC-1 | **Rules from a recording without voice.** A tester records "create folder". Vaayu proposes `folder.name required, max 64` from the request shape and the 422 response, and `name unique per parent` from the error "Folder name already exists". | 1 | Report: Phase 1. Rules to tests §1 (RESTGPT 97% precision on API rules). |
| UC-2 | **Understanding Report.** The reviewer sees rules grouped by feature, each with provenance chips and one-click evidence. They approve, edit, reject, mark "UI only, not a rule", answer questions and add missing rules. | 1 | Report: the review loop. Competitive landscape §4. |
| UC-3 | **Positive scenarios from approved rules.** Approved rules plus the recorded steps become draft test cases in the existing review flow, linked to rule versions. | 1 | Report: Phase 1 |
| UC-4 | **Narrated recording.** The SME says "duplicate names allowed nahi hain, viewer delete nahi kar sakta". The utterance is attached to the actions around it, and two `stated` rules appear. | 2 | Voice capture §1, §6. Report: Phase 2. |
| UC-5 | **Disagreement becomes a question.** Two of three extraction passes say "max 64", one says "max 100". The SME gets "What is the longest allowed folder name?" instead of a guessed rule. | 2 | Rules to tests §3 (ClarifyGPT) |
| UC-6 | **Boundary and negative tests.** For `name: 1..64, unique`, code generates empty, 1, 64, 65, wrong type and duplicate cases with expected results taken from the rule's oracle. | 3 | Rules to tests §2, §5 |
| UC-7 | **Role matrix.** For roles {owner, editor, viewer} × folder endpoints × {create, rename, delete}, every cell is allow, deny or "unspecified, ask the SME". Allow and deny cells become API tests with explicit deny oracles. | 3 | Rules to tests §2 (ABSENTIA 19 vs 3), §5 |
| UC-8 | **UI hides it but the API accepts it.** In a session, the viewer's Delete button is hidden, but a replayed request with the viewer's session returns 200. Vaayu raises an access-control finding, not a rule. | 3 | Rules to tests §6 |
| UC-9 | **Drift and staleness.** A new session shows `description` is now optional. Vaayu raises a conflict against the approved rule. Approving the change creates a new version and marks linked tests stale. | 2–3 | Rules to tests §4, §6 |
| UC-10 | **Admin governance.** An admin turns narration off for the workspace, or sets transcription to "India-hosted vendor only", sets audio retention to 0 days after transcription, and sees usage and cost. | 2 | Voice capture §5 |
| UC-11 | **AI tools read rules.** A developer asks Claude "what are the rules for folders?" through the existing MCP connector, which gets a `list_rules` tool (approved rules only). | 3 | Connectors design |
| UC-12 | **OS-level surface.** A flow crosses a native passkey sheet or a desktop app. *Not supported.* It is recorded as a known gap and counts towards the ADR-V02 revisit trigger. | — | Screen vs DOM §4 |

Tell and Explore mode add UC-13 to UC-15 and the `VY-TEL` and `VY-EXP` requirements:
[voice driving and exploration](./09-voice-driving-and-exploration.md).

## 3. Functional requirements

Priorities: **Must** ships in the named phase, **Should** ships if the phase allows it, and **Could** is later.

### Capture (CAP)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-CAP-01 | While recording, capture each fetch/XHR in the recorded tab's allowed origins: method, URL template, status, start and end time, the nearest preceding action id. | Must | 1 |
| VY-CAP-02 | For JSON bodies up to 64 KB, store the *shape* (keys, types, lengths, array sizes). Keep string samples only when they are at most 64 characters, are not secrets or personal data under the existing redaction, and belong to fields that look like enums. | Must | 1 |
| VY-CAP-03 | Keep the redacted text of 4xx/5xx error responses (for example "Folder name already exists"). | Must | 1 |
| VY-CAP-04 | Capture is off outside recording and on bot-guarded hosts (`isBotGuardedHost`), as for the existing page hooks. | Must | 1 |
| VY-CAP-05 | Narration is opt-in per recording, with a visible "Narrating" state and pause/resume tied to recording pause/resume. | Must | 2 |
| VY-CAP-06 | Audio chunks are written to Dexie as they arrive and survive the panel closing, a tab switch and a service worker restart. | Must | 2 |
| VY-CAP-07 | Live captions (Web Speech API, where available) are a preview only and are replaced by the batch transcript. | Could | 2 |

### Transcription (STT)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-STT-01 | Batch transcription with word or segment timestamps through a server-side adapter. No vendor key in the extension. | Must | 2 |
| VY-STT-02 | Hinglish narration is supported. Vendor chosen by spike S3 (ElevenLabs Scribe or Sarvam), behind one adapter interface. | Must | 2 |
| VY-STT-03 | Each utterance is converted to absolute epoch milliseconds and attached to actions in the window [start − 2 s, end + 1 s]. Utterances outside every window attach to the nearest preceding action within 10 s, or stay unattached. | Must | 2 |
| VY-STT-04 | The tester can drag an utterance to another action on the timeline. | Should | 2 |

### Extraction (EXT)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-EXT-01 | Extraction outputs only typed rule records that validate against `packages/vaayu-contracts`. Invalid output is discarded and logged. | Must | 1 |
| VY-EXT-02 | Every rule carries at least one evidence link and one provenance value. | Must | 1 |
| VY-EXT-03 | The first status follows the promotion policy: `stated`, error-backed or seen in 2+ sessions with variation goes to review. Anything else is `unverified`. | Must | 1 |
| VY-EXT-04 | Run N passes (default 3). Agreement is recorded per rule, and disagreements become questions. | Must | 2 |
| VY-EXT-05 | A candidate that contradicts an approved rule becomes a conflict, never an update. | Must | 2 |
| VY-EXT-06 | Disabled or hidden UI is recorded as `observed_ui` evidence and is never by itself a permission rule. | Must | 1 |
| VY-EXT-07 | Rules carry scope (tenant, role, environment, feature) so that data-dependent rules are not mistaken for universal ones. | Should | 2 |

### Review (REV)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-REV-01 | The Understanding Report lists rules by feature, with status, provenance and evidence that opens the exact timeline point, request or transcript span. | Must | 1 |
| VY-REV-02 | Decisions: approve, edit-and-approve, reject, "UI only", "needs more evidence". Each decision is an RPC that enforces role, four-eyes and workspace rules, and is logged. | Must | 1 |
| VY-REV-03 | "What did I miss?" lets the reviewer add a rule by hand (provenance `stated`, evidence = reviewer and time). | Must | 1 |
| VY-REV-04 | Questions and conflicts have their own tabs and are resolved by the same review functions. | Must | 2 |
| VY-REV-05 | Bulk approve of rules that are error-backed or stated and agreed by every pass, with one confirmation, following the Bulk authorize rules. | Should | 2 |

### Knowledge store (KB)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-KB-01 | Rules are immutable versions: `(rule_id, version)`, `superseded_by`, `app_build`, source session ids. | Must | 1 |
| VY-KB-02 | Generation can read only approved, current versions, through the `approved_rules` view and a security-definer function. | Must | 1 |
| VY-KB-03 | A test links to the rule versions it came from. A new approved version marks those links stale. | Must | 3 |
| VY-KB-04 | Semantic de-duplication (pgvector) | Could | 4 |

### Generation (GEN)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-GEN-01 | Positive scenarios: the LLM writes title, steps and expected results by reusing recorded steps and the step library. The output is draft test cases with `origin = 'vaayu'`. | Must | 1 |
| VY-GEN-02 | Boundary and negative values are enumerated by `vaayu-core`: min−1, min, max, max+1, empty, wrong type, duplicate. | Must | 3 |
| VY-GEN-03 | Pairwise combinations for rules with 3 or more independent parameters | Should | 3 |
| VY-GEN-04 | The full role × endpoint × action matrix, including deny cells and unspecified cells. Unspecified cells never produce tests. | Must | 3 |
| VY-GEN-05 | Every permission test carries its oracle (deny status codes, deny UI state) from the approved rule. A rule without an oracle cannot be approved. | Must | 3 |
| VY-GEN-06 | API tests are emitted as API Workbench definitions when the Workbench engine exists, and as a Playwright `request` export until then. | Must | 3 |

### Governance and integration (GOV, INT)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-GOV-01 | Feature id `vaayu` in `src/shared/featureCatalog.ts` and `private.features`. It hides the UI only. | Must | 1 |
| VY-GOV-02 | Workspace setting `vaayu_settings`: enabled, narration allowed, STT vendor policy, audio retention days, monthly job quota. Enforced by the Edge Function and the worker. | Must | 1 |
| VY-GOV-03 | First-run consent in the side panel before any microphone use, naming the STT sub-processor and retention. | Must | 2 |
| VY-GOV-04 | Usage and cost per workspace and job, visible to admins | Should | 2 |
| VY-INT-01 | All messages between the extension, the Edge Function, the worker and the console carry `contractVersion`. Unknown major versions are rejected with a clear error. | Must | 1 |
| VY-INT-02 | MCP `list_rules` tool (approved only, same token and audit as other MCP tools) | Should | 3 |

## 4. Non-functional requirements

| ID | Requirement | How checked |
| --- | --- | --- |
| NFR-PRIV-01 | Raw typed values, cookies, tokens and audio never go to the LLM. The dossier is built from redacted data only. | Unit tests on dossier builder; redaction fixtures |
| NFR-PRIV-02 | Audio is deleted from Storage once transcription succeeds and retention has passed (default 0 days). Local audio is deleted after upload and verified transcription, unless the tester keeps it. | Worker test; retention test in PGlite |
| NFR-PRIV-03 | Recording without narration sends nothing new to any vendor | Network assertion in E2E |
| NFR-SEC-01 | Every worker query is scoped by the job's `workspace_id`, and no client can read `private.vaayu_jobs` | PGlite RLS tests, worker integration test |
| NFR-REL-01 | No audio is lost to a service worker restart, a panel close or a network drop during recording | E2E with forced SW stop (spike S1 confirms the mechanism) |
| NFR-REL-02 | Jobs are idempotent and retried with backoff. A job stuck past its heartbeat is reclaimed. | Worker tests |
| NFR-PERF-01 | API evidence capture adds no more than 2 ms per request on the page's main thread (p95) | Spike S5 measurement, then a benchmark test |
| NFR-PERF-02 | From Stop to Understanding Report for a 30-minute session: under 10 minutes (p90) | Worker metrics |
| NFR-COST-01 | Vendor cost per 30-minute narrated session under US$1.50 at list prices | Usage table ([cost model](./03-architecture-hld.md#8-capacity-and-cost)) |
| NFR-OPS-01 | One kill switch per workspace and one global switch stop new jobs within one minute | Ops runbook test |

## 5. Acceptance criteria (by use case)

- **UC-1:** On the golden set of 5–10 labelled sessions (spike S4), `observed_api` rules reach a precision of at least
  0.85 before review. Every rule has a working evidence link.
- **UC-2:** A reviewer can approve, edit, reject or add a rule without leaving the page. A tester role cannot approve.
  An author cannot approve their own rule when self-approval is off. The database enforces both rules.
- **UC-3:** Generated drafts show up in Review with `origin = vaayu` and the rule links. Nothing is authorized
  automatically.
- **UC-4:** In E2E with a fake audio file (`--use-file-for-fake-audio-capture`), the expected utterance attaches to the
  expected action and produces a `stated` rule.
- **UC-5:** When the passes disagree, the item appears only as a question, never as a rule.
- **UC-6/7:** The expanded case count equals the formula for the rule's parameters. Unspecified cells produce zero
  tests and one SME item each.
- **UC-8:** A finding carries both pieces of evidence (the UI state and the request accepted with that role).
- **UC-9:** Approving a changed rule marks exactly the tests linked to the old version as stale.
- **UC-10:** With narration off in `vaayu_settings`, the Edge Function refuses audio upload with `narration_disabled`,
  even from an old extension build.
