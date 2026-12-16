# Decision log

Each record states the decision when it was made (17 December 2026). A later change adds a new ADR that replaces
the old one. The old one is not rewritten.

| ADR | Decision |
| --- | --- |
| V01 | One repository, separately deployed service |
| V02 | Vaayu is not a screen agent |
| V03 | Supabase, a Postgres queue and one Node worker |
| V04 | Batch speech-to-text through a server adapter; vendor chosen by measurement |
| V05 | Offscreen capture after a one-time permission tab; audio in Dexie until uploaded |
| V06 | Typed rules; the LLM proposes and code enumerates |
| V07 | The approval gate lives in the database |
| V08 | No vectors and no fine-tuning at the start |
| V09 | Immutable rule versions, conflicts and staleness |
| V10 | API evidence capture in the page world: shapes, not values |
| V11 | Vaayu needs a workspace; Bhramastra holds the vendor keys |
| V12 | Generated tests use the existing test case review |
| V13 | Versioned wire contracts |
| V14 | Reuse Agent-vayu's audio package as the speech worker |
| V15 | Tell mode is built on the AI Tester |
| V16 | Exploration may look at the test window; visual findings are only suspected |

## ADR-V01: One repository, separately deployed service

**Context.** A Vaayu feature usually touches a migration, the extension, the worker and the console together. One
team maintains everything. The API Workbench already hosts Node services from this repository.

**Decision.** Vaayu lives in this monorepo as `packages/vaayu-contracts`, `packages/vaayu-core` and
`services/vaayu-worker`, and is deployed as its own container. Clients reach it only through Supabase. An
architecture test keeps the worker from importing `src/` or `web/src/`.

**Alternatives.** Two repositories over HTTP (contract drift, split PRs, duplicated workflow). Two repositories plus a
published contracts package (adds release work).

**Consequences.** Atomic changes and one CI. The prompts are visible to every contributor. Move to its own repository
when one of the triggers in [HLD §1](./03-architecture-hld.md#when-to-split-into-its-own-repository) occurs.

## ADR-V02: Vaayu is not a screen agent

**Context.** Skydive has no API and runs on macOS only. Freefall is days old, runs only on Apple-silicon Macs, and has
open issues where it reports success on actions that did nothing. Vision agents cost about 1,000–1,800 tokens per screenshot, and
about 45x the tokens of a structured path in one case study. Independent web benchmarks are 20–50 points below
vendor claims. Bhramastra already owns the DOM and CDP layer, and Freefall's own users ask for a DevTools lane (#135).

**Decision.** No screen-control lane. Vaayu takes voice as input. All acting and replay stays in Bhramastra's DOM and
CDP runners. Canvas and WebGL pages, if needed, use `captureVisibleTab` screenshots and in-page coordinate clicks,
not OS control.

**Revisit when** a paying customer's critical flow crosses an OS surface that CDP cannot reach (native passkey
sheet, OS dialog, desktop app), and an independent benchmark shows a screen agent without silent false success.

**Consequences.** OS-level flows stay out of scope (UC-12).

## ADR-V03: Supabase, a Postgres queue and one Node worker

**Decision.** Use the existing Supabase project for data, files and the thin API. Use a `private.vaayu_jobs` table
with `FOR UPDATE SKIP LOCKED` and `LISTEN/NOTIFY` as the queue. Use one managed Node container as the worker. This
matches Workbench ADR-004 and ADR-005.

**Alternatives.** Redis/BullMQ, LangGraph.js, S3/MinIO, Kubernetes (the proposal). Edge Functions only (too short for
multi-pass extraction).

**Consequences.** One new runtime to operate. Add Redis only on a measured queue bottleneck.

## ADR-V04: Batch speech-to-text through a server adapter; vendor chosen by measurement

**Decision.** Record locally, upload after the recording, and transcribe in batch with timestamps in the worker behind a
`SpeechToText` interface. The candidates are ElevenLabs Scribe (best on read Hinglish and English, about $0.20 per hour)
and Sarvam (best on conversational Hinglish, India-hosted, about $1 per hour). Spike S3 picks the default. Web Speech is
a live-caption preview only.

**Consequences.** The transcript arrives after Stop, not live. Vendor keys stay server-side. A workspace can force
an India-hosted vendor. The adapter layer is built from reused code ([ADR-V14](#adr-v14-reuse-agent-vayus-audio-package-as-the-speech-worker)).

## ADR-V05: Offscreen capture after a one-time permission tab; audio in Dexie until uploaded

**Decision.** Microphone permission is granted once in an extension page opened as a full tab. Capture runs in an
offscreen document (`USER_MEDIA`, no lifetime limit) that writes chunks directly to Dexie. Side panel capture is not
used, because it stops when the panel closes. Content-script capture is not used, because it would prompt for the
site's origin and stop on navigation.

**Consequences.** Adds the `offscreen` permission and two unlisted pages. The evidence is forum-grade, so spike S1
confirms it before Phase 2.

## ADR-V06: Typed rules; the LLM proposes and code enumerates

**Context.** LLM errors concentrate in negative tests (13 of 14 oracle disagreements). Structured access-control
analysis recalled 19 of 30 flaws, while an unstructured agent on the same model recalled 3.

**Decision.** Rules are typed records. `vaayu-core` enumerates boundary values, pairwise combinations and the full
role matrix. Unspecified cells become questions. The LLM writes readable text and may not change values or
expectations, which the worker checks after generation.

## ADR-V07: The approval gate lives in the database

**Decision.** Generation reads only through `private.vaayu_rules_for_generation`, which uses the `approved_rules`
view. A trigger refuses test links to non-approved versions. Review decisions go only through `review_rule`, with the
same role, four-eyes and self-approval rules as test cases. Provenance carries evidence links, not just labels.

**Consequences.** No prompt or client bug can generate from an unreviewed rule.

## ADR-V08: No vectors and no fine-tuning at the start

**Decision.** Use relational filtering by app, feature and role, and put the whole slice in the prompt with prompt caching.
pgvector waits for Phase 4 (de-duplication, transcript search). No fine-tuning.

**Why.** A knowledge base under about 200k tokens fits in context. Rules change every release. Fine-tuning injects new
facts poorly and keeps no provenance.

## ADR-V09: Immutable rule versions, conflicts and staleness

**Decision.** An approved version is never updated. A contradiction from a new session becomes a conflict for the SME.
Approving a change supersedes the old version and marks linked tests stale.

## ADR-V10: API evidence capture in the page world: shapes, not values

**Context.** The recorder's network tracker records only that a request started and ended. API traffic is the
highest-precision rule channel (RESTGPT: 97% precision).

**Decision.** While recording, extend the MAIN-world tracker to report method, URL template, status, JSON body shapes,
enum-like samples that pass redaction, and redacted error text. `chrome.debugger` is not used in the tester's own tab:
it shows the "debugging this browser" bar and allows only one client.

**Alternatives.** CDP `Network` domain (full fidelity, but intrusive for a tester's own tab). No capture (loses the best
channel).

**Consequences.** A new privacy surface, covered by redaction, shape-only storage and a disclosure in the privacy policy.
Spike S5 measures overhead.

## ADR-V11: Vaayu needs a workspace; Bhramastra holds the vendor keys

**Decision.** Extraction and generation need a signed-in workspace. Vendor keys live in the worker environment, with
per-workspace quotas, so customers set nothing up. Bring-your-own-key comes in Phase 4.

**Consequences.** Claude and the STT vendor become named sub-processors in the privacy policy. Usage is metered.

## ADR-V12: Generated tests use the existing test case review

**Decision.** Generated UI tests are draft test cases (`origin = 'vaayu'`) in the existing flow. API tests become
Workbench definitions, or a Playwright export until the Workbench exists. There is no parallel test store.

**Consequences.** Suites, the companion, CI, revisions and Bulk authorize work unchanged.

## ADR-V13: Versioned wire contracts

**Decision.** Every job, upload manifest and result carries `contractVersion`. A consumer accepts the same major
version and ignores unknown fields. A mismatch returns `contract_mismatch`, telling the user to update.

**Consequences.** Old extension builds fail clearly instead of silently. This is also what makes ADR-V01's later split
cheap.

## ADR-V14: Reuse Agent-vayu's audio package as the speech worker

**Context.** We already have Agent-vayu, an MIT clone of Freefall 0.2.0. About 80% of it is desktop screen control,
which ADR-V02 keeps out. Its Python `audio` package (about 2k lines with tests) already has multi-vendor STT, local ONNX
models, an energy VAD, a silence check and transcript cleaning. The user's direction is to reuse and tune, not rewrite.

**Decision.** Copy that package (plus `redact.py` and `safety/egress.py`) into `services/vaayu-speech/` in this
repository, keeping the MIT notice and recording the upstream commit in `VENDORED.md`. Commit the copy unchanged,
then tune it in separate commits: timestamps, ElevenLabs Scribe and Sarvam adapters, webm input, VAD splitting,
`stt_policy`, a Linux image. It runs as a second worker that claims only `transcribe` jobs. Nothing else from
Agent-vayu is copied.

**Alternatives.** Port the logic to TypeScript (one language, but a rewrite, and the local models would not come along).
Make Agent-vayu the base of Vaayu (goes against ADR-V02). Keep the worker in a fork of the Agent-vayu repository (two
repositories and the desktop code alongside it; chosen against by the user on 17 December 2026).

**Consequences.** Python joins CI (`pytest`, `ruff`) and hosting (one more container). The "no third-party" STT tier
comes early. Upstream fixes are merged by hand. Spike S7 reviews the copied code before Phase 2.

## ADR-V15: Tell mode is built on the AI Tester

**Context.** The user wants to speak a step and have it done and recorded. The AI Tester already acts through the DOM
and leaves a draft test case from what the recorder saw.

**Decision.** A push-to-talk command becomes one instruction to the AI Tester in a test window that stays open. Saved
blocks and logins replay without a model call. Speech for commands goes to an authenticated endpoint on
`vaayu-speech` for clips up to 30 seconds. Approval stays a click. Tell mode ships before the rule pipeline.

**Alternatives.** A screen agent (ADR-V02). Transcribing commands in an Edge Function (would not reuse the Python
adapters). Web Speech only (Hinglish quality and timing not proven; spike S8 compares).

**Consequences.** The speech worker gains a public, authenticated, rate-limited endpoint. The model key for the agent is
[the tester's own for now](./09-voice-driving-and-exploration.md#7-model-key-for-tell-and-explore-mode), with a
workspace-key proxy before the closed beta.

## ADR-V16: Exploration may look at the test window; visual findings are only suspected

**Context.** The AI Tester reads page structure only, so it cannot see overlap, cut-off text or broken images. Vision
models are non-deterministic and can report a problem that is not there.

**Decision.** Explore mode takes a masked screenshot of the test window for each new screen state and asks a
vision-capable model. Its findings are *suspected* until a person confirms them, and never fail a replay. Nothing
outside the test window is captured.

**Consequences.** Screenshots are a new flow to a model provider: they need consent, a privacy policy line and the
workspace switch. Use test data.
