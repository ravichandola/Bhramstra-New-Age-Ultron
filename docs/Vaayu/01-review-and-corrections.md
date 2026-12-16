# Review and corrections

This page records what this plan changes from the original Teach & Test proposal and from the
[validation report](../../reports/Teach%20and%20Test%20proposal%20validation.md), and what a check of the
codebase on 17 December 2026 found.

## 1. What Vaayu is, and is not

| Question | Answer |
| --- | --- |
| Is Vaayu an OpenAI Skydive or Freefall clone that controls the screen? | No. Skydive has no API and runs on macOS only. Freefall is two days old, runs only on Apple-silicon Macs, and reports success on actions that did nothing (#214, #939, #1159). For a testing tool, a false pass is the worst defect. ([screen vs DOM](../../research_notes/Teach%20and%20Test%20proposal%20validation/screen_vs_dom_agents.md#3-freefall-and-openai-skydive-capabilities-maturity-platforms-adoption)) |
| What does it take from the Skydive idea? | Voice as the input. The SME talks while working and the system learns from it. |
| Who acts on the page? | Bhramastra, as it does today: the recorder, the AI Tester (`agent.content.ts` plus CDP diagnostics), the companion's Playwright runner and CI. |
| Is Vaayu a separate product? | It is a separate *service*, but customers see it inside Bhramastra: the extension, the Admin Console and the existing review flow. It has no UI of its own. |

## 2. Changes from the proposal

| Proposal said | This plan | Why |
| --- | --- | --- |
| Redis/BullMQ job queue | A Postgres job table with `FOR UPDATE SKIP LOCKED` | One less system to run. It is the same choice as the API Workbench (Workbench ADR-004). |
| LangGraph.js orchestration | Plain TypeScript pipelines in the worker | The pipelines are fixed and short (transcribe, extract, generate). A graph framework adds no capability. |
| S3/MinIO object store | The existing private Supabase Storage bucket `workspace/<id>/vaayu/...` | It already has per-workspace policies, signed URLs and the `purge-storage` clean-up. |
| Docker/Kubernetes platform | One managed container for the worker. Supabase hosts everything else. | Shared with the Workbench hosting pattern (Workbench ADR-005). |
| Screen agent (Freefall) for coverage | No screen lane. DOM and CDP only. | Cost (about 45x more tokens in one measured case), false passes, privacy of full-screen streaming. Revisit trigger in [ADR-V02](./06-decision-log.md#adr-v02-vaayu-is-not-a-screen-agent). |
| pgvector knowledge base | Relational rules plus whole-slice prompting with prompt caching. pgvector comes later, for de-duplication only. | Under about 200k tokens a knowledge base fits in the prompt, and 1,000 rules is about 50k–150k tokens. |
| Fine-tuning per app | None | Fine-tuning learns new facts poorly and keeps no provenance, and rules change every release. |
| AI understands the app and writes the tests | The AI proposes typed rules, the SME approves them, code enumerates negative and role cases, and the AI writes readable text | Recall from speech is about 60%, 13 of 14 wrong GPT-5 tests were negative cases, and inferred rules have no published accuracy. |
| Voice first | Phase 1 runs without voice. Narration arrives in Phase 2. | The loop must prove its value on data already captured. Voice is cheap for others to copy. |

## 3. Corrections to the validation report from the codebase

| Report assumption | What the code shows | Consequence for the plan |
| --- | --- | --- |
| "Network capture for the high-precision channel" already exists | `src/collector/networkTracker.ts` reports only that a fetch or XHR **started and ended** (`{type, id, t}`), so the recorder knows when to wait. It records no method, URL, status or body. The AI Tester's CDP diagnostics see failed requests and 4xx/5xx (query stripped), but only in the AI Tester's own window. | Phase 1 has to **build API evidence capture during recording** (method, URL template, status, body shapes, redacted error text). This is new work and a new privacy surface. See [ADR-V10](./06-decision-log.md#adr-v10-api-evidence-capture-in-the-page-world-shapes-not-values). |
| Review states can be reused | The draft → submitted → approved → revision flow exists **for test cases** (`submit_test_case`, `review_test_case`, `edit_approved_test_case`). | Rules get their own tables and review functions that copy the same pattern: security-definer functions, role checks, four-eyes rule, activity log. Generated tests go into the existing test case flow unchanged. |
| An Edge Function can do the work | Edge Functions suit short requests. Extraction runs three passes over a dossier of tens of thousands of tokens and can take minutes. | Edge Function `vaayu` stays thin: auth, switches, quotas, signed uploads, enqueueing. Long work runs in the worker. |
| An admin switch "fits the feature-access model" | Feature access **hides only**, as `docs/feature-access.md` says plainly. | Two controls: a feature id `vaayu` (hides the UI) and a workspace setting `vaayu_settings.enabled`, plus narration policy, which the Edge Function and the worker **enforce**. |
| LLM keys | The AI Tester uses the person's own key, kept in the browser. | Vaayu runs on the server, so it uses Bhramastra-owned vendor keys with per-workspace quotas: no setup for customers. Bring-your-own-key comes later. The privacy policy has to name the new sub-processors. |
| The extension already has the permissions | `wxt.config.ts` lists `debugger` but not `offscreen`. | Adding `offscreen` (Phase 2) triggers Chrome Web Store review. Update `docs/store/permissions.md` and the privacy policy in the same release. |

## 4. Assumptions to confirm

1. "Vaayu" names the voice-and-understanding service described here, not a screen-control agent. If a screen agent
   is wanted, read ADR-V02 first. It sets out the evidence and the one condition under which this plan would add one.
2. Vaayu needs a signed-in workspace. Recording, narration capture and local playback still work without one, but
   extraction and generation do not.
3. Customers do not create vendor accounts. Bhramastra holds the speech-to-text and Claude keys in the worker's
   environment.
4. The first customers are Indian teams that narrate in Hinglish, so the speech-to-text choice is made on a Hinglish
   test set (Phase 0, spike S3).
