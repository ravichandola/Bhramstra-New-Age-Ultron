# Tech stack

What each part of Vaayu is built with. **Bold** marks something new to Bhramastra. Everything else is already in
the repository and is reused as it is. Versions are the ones in `package.json` on 17 December 2026, or the version
to pin when the part is added.

## 1. Stack by layer

```mermaid
flowchart TB
  subgraph Browser["Chrome extension (TypeScript)"]
    E1["WXT 0.21 · React 18 · Zustand 5 · Tailwind 4 · @bhramastra/ui"]
    E2["Dexie 4 (IndexedDB) · MV3 service worker"]
    E3["Offscreen API · MediaRecorder (webm/opus) · Web Speech (preview)"]
  end
  subgraph Shared["Shared packages (TypeScript)"]
    S1["vaayu-contracts: Zod 4"]
    S2["vaayu-core: pure TS"]
  end
  subgraph Cloud["Supabase (existing project, Tokyo)"]
    C1["Postgres + RLS · pg_cron · Realtime"]
    C2["Storage (workspace bucket) · Edge Functions (Deno)"]
  end
  subgraph Workers["Managed containers"]
    W1["vaayu-worker: Node 22 · TypeScript · @anthropic-ai/sdk · pg"]
    W2["vaayu-speech: Python 3.12 · reused from Agent-vayu audio · ffmpeg · onnx-asr"]
  end
  subgraph Vendors
    V1["Claude API: claude-opus-5-5, claude-haiku-5-5"]
    V2["STT: ElevenLabs Scribe · Sarvam · (OpenAI/Groq/Gemini via reused adapters)"]
  end
  Browser --> Cloud
  Workers --> Cloud
  W1 --> V1
  W2 --> V2
  Console["Admin Console: React 18 · Vite · layered web/src"] --> Cloud
```

| Layer | Technology | New? | Why this choice |
| --- | --- | --- | --- |
| Extension shell | WXT 0.21, Manifest V3, TypeScript 5.7 strict | — | Existing |
| Extension UI | React 18, Zustand 5, Tailwind 4, Radix, `@bhramastra/ui` | — | Existing. Colours only from `packages/ui/src/tokens.css`. |
| Local storage | Dexie 4: schema v12 adds `apiObservations`, `narrationChunks`, `utterances` | Tables new | Source of truth on the computer. Survives service worker stops. |
| API evidence capture | MAIN-world fetch/XHR patch (extends `networkTracker.ts`) | Extended | No `debugger` bar in the tester's tab ([ADR-V10](./06-decision-log.md#adr-v10-api-evidence-capture-in-the-page-world-shapes-not-values)) |
| Audio capture | **`chrome.offscreen` (`USER_MEDIA`)**, `getUserMedia`, `MediaRecorder` (`audio/webm;codecs=opus`, 10 s chunks) | Yes | Survives panel close and tab switch ([ADR-V05](./06-decision-log.md#adr-v05-offscreen-capture-after-a-one-time-permission-tab-audio-in-dexie-until-uploaded)) |
| Live captions (optional) | Web Speech API, `processLocally` where available | Yes | Preview only, never the transcript |
| Contracts | **Zod 4** schemas in `packages/vaayu-contracts`. JSON Schema is exported for the Python worker and for Claude structured output. | Yes | One definition for TypeScript, Python, the model and the database |
| Pure logic | `packages/vaayu-core` (TypeScript, no dependencies) | Yes | Runs in the browser, Deno and Node, and is unit-tested |
| Database | Supabase Postgres, RLS, security-definer functions, `pg_cron` (retention), Realtime (new rules for reviewers) | Tables new | Existing rules and test patterns (PGlite) |
| Files | Supabase Storage, bucket `workspace/<id>/vaayu/...`, signed upload URLs, `purge-storage` | Folder new | Existing policies and clean-up |
| Thin API | Supabase Edge Function **`vaayu`** (Deno, TypeScript) | Yes | Auth, switches, quota, signed uploads, enqueue |
| Job queue | Postgres table `private.vaayu_jobs`, `FOR UPDATE SKIP LOCKED`, `LISTEN/NOTIFY` | Yes | No broker. Same as Workbench ADR-004. |
| Extraction and generation worker | **Node 22, TypeScript, `@anthropic-ai/sdk`** (streaming, structured output, prompt caching, refusal fallback), **`pg`** (claim, listen), `@supabase/supabase-js` (Storage), Zod, JSON-lines logs | Yes | Same language as the rest. Imports the shared contracts directly. |
| Speech worker | **Python 3.12**: the `audio` package **reused from Agent-vayu** (STT adapters, VAD, silence check, transcript cleaning, local ONNX models), plus `httpx`, `jsonschema`, `psycopg 3`, **ffmpeg** (webm/opus to 16 kHz PCM) | Yes | Reuse instead of rewrite ([reuse plan](./08-agent-vayu-reuse.md), [ADR-V14](./06-decision-log.md#adr-v14-reuse-agent-vayus-audio-package-as-the-speech-worker)) |
| LLM | Claude API: `claude-opus-5-5` (extraction, generation; adaptive thinking, effort `high`), `claude-haiku-5-5` (cheap passes), Message Batches for nightly drift jobs | Yes | Rule quality is the product. Cost in [HLD §8](./03-architecture-hld.md#8-capacity-and-cost). |
| Speech-to-text | ElevenLabs Scribe and Sarvam (adapters added to the reused package). OpenAI, Groq, Gemini, DeepSeek and self-hosted Whisper/Parakeet/Canary come with the reused package. | Yes | Spike S3 picks the default on Hinglish |
| Admin Console | React 18, Vite, `web/src` layers (domain → application → infrastructure → features) | Screens new | Existing app and architecture test |
| AI tools | Existing `mcp` Edge Function, with `list_rules` and `get_rule` | Tools new | Same tokens and audit |
| Hosting | Supabase (existing). **Managed containers** for `vaayu-worker` and `vaayu-speech`, on the same platform as the Workbench workers. | Yes | No Kubernetes until the Workbench triggers apply |
| Secrets | Container environment: `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `SARVAM_API_KEY` | Yes | Never in the extension, console or repository |

## 2. Testing and CI

| Kind | Tool | Notes |
| --- | --- | --- |
| Unit, contract, worker | Vitest 3 (`// @vitest-environment node` for the worker) | Part of `pnpm test` |
| Database rules | PGlite 0.6 (`supabase/tests/vaayu*.test.ts`) | No Docker needed |
| Speech worker | **pytest**, plus the reused Agent-vayu audio tests | New CI job `speech`, run when `services/vaayu-speech/**` changes |
| Contract across languages | JSON Schema from Zod, validated in pytest with `jsonschema` | The same idea as Agent-vayu's `test_protocol_spec.py` |
| Extension E2E | Playwright 1.51 with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture` | Fake vendor adapters |
| Backend E2E | Playwright backend config with local Supabase (Docker) | |
| Quality evaluation | Node script against the golden set, nightly, using the real Claude API | Reports a trend, does not block |
| Lint | Existing `pnpm lint:design`, `typecheck`; **ruff** for Python (as in Agent-vayu) | |

`pnpm verify` gains two rules: changes under `services/vaayu-speech/` run `pytest` and `ruff`, and changes under
`packages/vaayu-*` or `services/vaayu-worker/` run their Vitest suites and the worker architecture test.

## 3. What is deliberately not in the stack

| Not used | Instead | Revisit when |
| --- | --- | --- |
| Redis, BullMQ | Postgres queue | Queue age stays above 15 minutes at normal load |
| LangGraph.js or other agent frameworks | Plain pipelines | A pipeline needs model-chosen branching |
| S3 or MinIO | Supabase Storage | A file exceeds Storage limits |
| pgvector | Relational filters plus a whole slice in the prompt | Duplicate candidates exceed 10% of review load (Phase 4) |
| Kubernetes | Managed containers | Workbench's Kubernetes triggers |
| Screen control (Agent-vayu's brain, Swift app, Rust clients) | Bhramastra DOM and CDP runners | ADR-V02 revisit trigger. Then run Agent-vayu as a separate process; nothing is copied. |
| Fine-tuning | Prompts plus approved rules in context | Never planned |
