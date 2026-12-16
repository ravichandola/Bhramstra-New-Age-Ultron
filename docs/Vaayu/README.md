# Vaayu: teach Bhramastra by talking

Vaayu (वायु, "air") is the listening and understanding layer of Bhramastra. A subject-matter expert (SME) records a
flow in the extension and explains it out loud. Vaayu turns the recording, the narration and the API traffic into
**business rules with evidence**. An SME corrects those rules in an Understanding Report, and approved rules then
generate UI, API, boundary and role tests through Bhramastra's existing review and run machinery.

The name comes from the Skydive idea: you talk, and the machine acts. The research behind this plan changes one part
of that idea. **Vaayu listens and reasons, while Bhramastra's DOM and CDP layer does all the acting.** Vaayu never
streams the screen and never drives the operating system ([ADR-V02](./06-decision-log.md#adr-v02-vaayu-is-not-a-screen-agent)).

**Three ways of working.** *Narrate:* you work and talk, and Vaayu learns the rules. *Tell:* you speak a step and
Bhramastra does it and records it. *Explore:* it walks the app and reports what looks wrong. Tell and Explore reuse
the AI Tester and are built first ([09](./09-voice-driving-and-exploration.md)).

**Status:** design, ready for Phase 0 spikes (17 December 2026). Nothing in this folder is built yet.

## The plan in one view

```mermaid
flowchart LR
  SME["SME records and narrates"] --> Ext["Bhramastra extension<br/>actions, API evidence, audio"]
  Ext --> Dexie[("Dexie<br/>source of truth on the computer")]
  Ext -->|"redacted session dossier, audio"| Supa["Supabase<br/>Postgres + RLS, Storage, Edge Function 'vaayu'"]
  Supa <-->|"Postgres job queue"| Worker["vaayu-worker (Node)<br/>extract · generate"]
  Supa <-->|"transcribe jobs"| Speech["vaayu-speech (Python)<br/>reused from Agent-vayu"]
  Speech --> STT["Speech-to-text vendor<br/>or local model"]
  Worker --> LLM["Claude API"]
  Supa --> Console["Admin Console<br/>Understanding Report, rule review, role matrix"]
  Console -->|"approve"| Supa
  Supa -->|"approved rules only"| Worker
  Worker -->|"draft test cases"| Review["Existing test case review"]
  Review --> Runs["Existing suites, companion, CI"]
```

- **One repository, two deployables.** Vaayu is a separately deployed service (`services/vaayu-worker`) in this
  monorepo, with its contracts in `packages/vaayu-contracts`. It is not a second repository. Its boundaries are
  drawn so that moving it out later means moving a folder, not redesigning it
  ([ADR-V01](./06-decision-log.md#adr-v01-one-repository-separately-deployed-service)).
- **The loop is the product, not voice:** observe, extract rules with provenance, have the SME review them, keep
  them versioned, and generate tests only from approved rules.
- **The LLM proposes and code enumerates.** Negative, boundary and role × endpoint × action cases come from
  deterministic code over typed rules.
- **The approval gate is enforced in the database, not in a prompt.**
- **Supabase plus two small workers on one Postgres queue:** `vaayu-worker` (Node) extracts and generates, and
  `vaayu-speech` (Python) transcribes. There is no Redis, BullMQ, LangGraph, S3/MinIO or Kubernetes, and the workers
  share their hosting pattern with the API Workbench workers.
- **Reuse before rewrite.** `vaayu-speech` is built from the audio package of our existing Agent-vayu code (a Freefall
  0.2.0 clone, MIT), copied and tuned ([reuse plan](./08-agent-vayu-reuse.md)).

## Documents

| # | Document | Read it for |
| --- | --- | --- |
| 01 | [Review and corrections](./01-review-and-corrections.md) | What changes from the Teach & Test proposal and report, and what the codebase check found |
| 02 | [Requirements and use cases](./02-requirements.md) | Personas, use cases, numbered requirements, NFRs, acceptance criteria |
| 03 | [High-level design](./03-architecture-hld.md) | Repository decision, building blocks, integration styles, end-to-end flows, threat model, cost |
| 04 | [Low-level design](./04-design-lld.md) | Contracts, database and RLS, extension internals, worker pipelines, algorithms, console |
| 05 | [Integration plan](./05-integration-plan.md) | Phases 0–4, end-to-end walkthrough, rollout, testing, operations, outcomes and metrics |
| 06 | [Decision log](./06-decision-log.md) | ADR-V01 to ADR-V16 |
| 07 | [Tech stack](./07-tech-stack.md) | What every layer is built with, what is new, what is deliberately left out |
| 08 | [Reusing Agent-vayu](./08-agent-vayu-reuse.md) | What the existing Agent-vayu code is, what Vaayu copies and tunes, and what stays out |
| 09 | [Voice driving and exploratory testing](./09-voice-driving-and-exploration.md) | Tell mode (speak and it happens) and Explore mode (walks the app and looks at each screen) |

**Reading order:** decision-makers read this page → 03 §1–2 → 05 §7. Builders read 01 → 02 → 03 → 04 → 05.
Testers read 02 → 05 §5.

## Sources

| Source | Used for |
| --- | --- |
| [Teach & Test proposal validation (report)](../../reports/Teach%20and%20Test%20proposal%20validation.md) | The verdict, the phased plan, the two decision metrics |
| [Competitive landscape](../../research_notes/Teach%20and%20Test%20proposal%20validation/competitive_landscape.md) | Why the reviewed rule loop is the differentiator |
| [Rules to tests](../../research_notes/Teach%20and%20Test%20proposal%20validation/rules_to_tests.md) | Extraction accuracy by channel, hybrid generation, approval gate, storage |
| [Screen vs DOM agents](../../research_notes/Teach%20and%20Test%20proposal%20validation/screen_vs_dom_agents.md) | Why Vaayu is not a screen agent |
| [Voice capture in MV3](../../research_notes/Teach%20and%20Test%20proposal%20validation/voice_capture_mv3.md) | Offscreen capture, speech-to-text choice, consent, alignment |
| [System architecture](../architecture.md), [Supabase backend](../supabase-backend.md), [Test cases](../test-cases.md), [Connectors](../connectors-design.md), [API Workbench](../Workbench/README.md) | What already exists and what Vaayu reuses |

## Words used here

| Word | Meaning |
| --- | --- |
| Session dossier | The redacted bundle sent for extraction: actions, checkpoints, aligned utterances, API observations, the app's approved rules for that area |
| Utterance | One transcribed stretch of narration with absolute start and end times |
| API observation | One request seen while recording: method, URL template, status, body *shapes*, redacted error text |
| Rule | A typed statement about the app (field constraint, state transition, permission, workflow) with provenance and evidence |
| Provenance | Where a rule came from: `stated` (narration), `observed_api`, `observed_ui`, `inferred` |
| Evidence link | A pointer from a rule to the exact action, request, error or transcript span that supports it |
| Candidate / unverified / approved | Rule states. Only approved rules can generate tests. |
| Understanding Report | The console screen where the SME reviews what Vaayu understood, answers its questions and adds what it missed |
| Question | A point on which extraction passes disagreed, shown to the SME instead of being turned into a rule |
| Unspecified cell | A role × resource × action combination that has no approved rule. It is shown as "ask the SME", never guessed. |
| Conflict | A new session contradicts an approved rule. It becomes an SME item and never updates the rule silently. |
| Stale test | A test linked to a rule version that has since been replaced |
