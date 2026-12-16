# Reusing Agent-vayu

Agent-vayu (`/Users/ravichandola/Documents/Agent-vayu`, remote `ravichandola/Agent-vayu`) is the code we already have.
This page records what it is, what Vaayu reuses from it, what has to be tuned, and what stays out. The rule is
**reuse and tune, do not rewrite**, wherever the reused code fits the [design](./03-architecture-hld.md).

## 1. What Agent-vayu is

| Fact | Detail |
| --- | --- |
| Origin | A clone of **Freefall 0.2.0** (`walidboulanouar/freefall`), the project assessed in the [screen vs DOM research](../../research_notes/Teach%20and%20Test%20proposal%20validation/screen_vs_dom_agents.md#3-freefall-and-openai-skydive-capabilities-maturity-platforms-adoption). All 49 commits are by upstream contributors. The latest is from 2026-12-16. No Vayu-specific change has been made yet. |
| Licence | MIT, "Copyright (c) 2026 Freefall contributors". Reuse is allowed. Copied files keep the copyright and licence notice. |
| What it does | A voice-and-screen agent for the desktop: listens, sees the screen, and posts mouse and keyboard events. macOS app in Swift, experimental Windows and Linux clients in Rust, and a "brain" in Python with a WebSocket protocol and an MCP server. |
| Size | About 70k lines plus about 35k lines of tests: Python brain about 26k, Swift app about 22k, Rust clients about 23k, protocol schema 0.6k |
| Known issues that matter for testing | Upstream reports success on typing that did nothing (#214, #939) and a stopped task reported as done (#1159). These are in the screen-control parts, which Vaayu does not reuse. Recheck them before any future OS lane. |

## 2. How much fits Vaayu

Vaayu as designed listens, understands and generates. It does not control the screen. So the reuse is concentrated
in Agent-vayu's **audio, policy and contract** code. The **screen-control** code (about 80% of the lines) stays out,
by [ADR-V02](./06-decision-log.md#adr-v02-vaayu-is-not-a-screen-agent).

| Agent-vayu module | Lines | What it does | Vaayu use | How |
| --- | --- | --- | --- | --- |
| `audio/stt.py` | 420 | Pluggable STT: OpenAI, Groq and other OpenAI-compatible APIs, Gemini, DeepSeek, self-hosted Whisper. ISO language codes, with `hi` supported. | **Speech worker adapters** | **Copy, then tune** (timestamps, new vendors) |
| `audio/local_speech.py` | 395 | On-device models through onnx-asr (Parakeet v3, Canary 180M, Whisper small/turbo), pinned and hash-checked downloads | **"No third-party" STT tier** run inside our own container (the Phase 4 privacy tier, ready early) | **Copy** |
| `audio/vad.py` | 140 | Energy VAD with adaptive noise floor and hangover | Split long narration into utterances before STT. Skip silence. | **Copy** |
| `audio/utterance.py` | 142 | `heard_speech` (skip silent audio), `clean_transcript` (drops `[BLANK_AUDIO]`, `(coughing)`), `is_stop` | Do not pay for silent chunks. Clean transcripts. | **Copy** (`is_stop` unused) |
| `audio/sources.py` | 113 | WAV read and write, resample, mic chunks | WAV and resample helpers. Mic code unused. | **Copy** helpers |
| `audio/early.py`, `audio/voice.py` | 437 | Live push-to-talk pipeline, early transcription, "addressed to agent" decision | Not needed for batch narration. Possible later for live voice commands. | Keep for later |
| `redact.py` | 345 | Scrubs keys, bearer tokens and URL credentials from logs and error text | Worker and speech worker logs | **Copy** (Python). Port the patterns into the TS worker logger. |
| `safety/egress.py` | 94 | The brain checks which provider a caller may send audio or frames to, against the user's own configuration | Enforce `stt_policy` (`any`, `india_only`, `on_device_only`) in the speech worker | **Copy, then tune** to read `vaayu_settings` |
| `decide/base.py`, `decide/structured.py` | 280 | Typed, bounded judgments (predicate, choice, score) with strict validation | The pattern for questions and agreement checks | **Port the idea** to `vaayu-core` |
| `clock.py`, `bench_live.py`, `benchmarks/` | 810 | Per-step timing clocks and latency benchmarks | Measure Stop → report and STT latency (NFR-PERF-02) | **Port the idea** |
| `protocol/` + `tests/test_protocol_spec.py` | 625 + tests | Versioned JSON Schema contract, checked in four languages | `vaayu-contracts` → JSON Schema → pytest check | **Copy the approach** |
| `providers/` | 3,545 | Many LLM vendors, streaming text | Not needed: the worker uses the official Anthropic SDK, with structured output and caching | Do not reuse |
| `mcp/` | 213 | Agent-vayu's own MCP server | Bhramastra already has its MCP connector | Do not reuse now. It becomes the integration point for a future OS lane. |
| `brain/`, `commands.py`, `act/`, `capture/`, `point/`, `live/`, `server/`, `instant.py`, `draw.py` | about 13k | Screen planner, command grammar, OS input, screen capture | Out of scope (ADR-V02) | Do not copy |
| `app/` (Swift), `clients/` (Rust) | about 45k | Desktop apps and clients | Out of scope | Do not copy |

**Honest size of the reuse:** about 2,000 lines of Python copied (about 3% of Agent-vayu), with their tests, plus
three ideas ported to TypeScript. That is the part that fits a browser-plus-server design. Copying more would mean
building a desktop screen agent, which the research rules out for a testing product. Even so, this reuse saves the
most fiddly part of Phase 2: a tested multi-vendor STT layer with on-device models and silence handling.

## 3. Where the reused code runs

The reused `audio` package becomes a second, small worker that claims only `transcribe` jobs from the same queue.

```mermaid
flowchart LR
  Q[("private.vaayu_jobs")] -->|"kind = transcribe"| SP["vaayu-speech (Python)<br/>reused audio package"]
  Q -->|"kind = extract / generate"| W["vaayu-worker (Node)"]
  SP --> ST[("Storage: audio chunks")]
  SP --> V["Scribe / Sarvam / others<br/>or local ONNX model"]
  SP -->|"utterances (contract JSON)"| DB[("Postgres")]
  W --> DB
```

- **Location:** `services/vaayu-speech/` in this repository. The copied files sit under `src/vaayu_speech/audio/`, unchanged
  where possible, with `VENDORED.md` recording the upstream repository, the commit hash and every local change.
- **Why copy, not depend on the Agent-vayu repository:** a 70k-line desktop app as a dependency for 2k lines would
  bring its release churn and pinned macOS dependencies (`pyobjc`, `ScreenCaptureKit`) into a server image. Copying
  with a recorded upstream commit lets us pull later upstream fixes on purpose.
- **Contract:** the worker validates job payloads and results against the JSON Schema exported from
  `packages/vaayu-contracts` (with `jsonschema`, which Agent-vayu already pins).

## 4. Tuning list (what changes in the copied code)

| # | Change | Why | Size |
| --- | --- | --- | --- |
| T1 | Extend the `STT` protocol from `transcribe(pcm, rate) -> str` to return `Transcript { text, segments[{text,startMs,endMs}], words?[] }` | Alignment to actions needs timestamps. Every current adapter returns text only. | Medium: OpenAI `verbose_json` timestamps, Whisper-server segments, onnx-asr timestamps where the model gives them; otherwise VAD utterance boundaries serve as segment times |
| T2 | Add `ElevenLabsScribe` and `SarvamBatch` adapters, following the existing `create(...)` convention | The two Hinglish leaders from the research are missing | Small–medium each |
| T3 | Add Sarvam `codemix` output and language `hi` / auto-detect handling | Keeps English UI words in Latin script | Small |
| T4 | Input from webm/opus chunks: ffmpeg decode to 16 kHz mono PCM16, then the existing `resample` | The browser records opus. The copied code expects PCM WAV. | Small |
| T5 | Use `vad.py` and `heard_speech` to cut long recordings into utterances of at most 30 s and drop silent ones before calling a vendor | Sarvam REST takes at most 30 s per request, and silence costs money | Small |
| T6 | Replace `config.py` lookups with job payload plus `vaayu_settings`. Tune `egress.check` to enforce `stt_policy`. | The server has no desktop config file | Small |
| T7 | Remove desktop-only imports (`sounddevice` mic path, `pyobjc`) from the copied files | Linux server image | Small |
| T8 | Run the copied tests under pytest in CI. Add tests for T1–T6. Add Hinglish fixtures from spike S3. | Keep the reuse safe | Medium |
| T9 | Check the Hindi quality of the local models (Parakeet v3, Canary, Whisper small and turbo) on the S3 set before offering `on_device_only` to Hinglish teams | Local models differ a lot on Hindi and code-mixed speech | Part of S3 |

## 5. Steps to bring the code in

1. **Spike S7 (Phase 0):** read the copied files in full, run their tests, and do a security review (they call
   external services and download model files). Confirm licences of the model files listed in `local_speech.py`.
2. Create `services/vaayu-speech/` with `pyproject.toml` (exact pins copied from Agent-vayu, minus the desktop ones),
   a Dockerfile (Python 3.12 slim plus ffmpeg), the MIT `LICENSE` notice and `VENDORED.md`.
3. Copy the modules in §2 marked **Copy**, keeping file headers. Commit them unchanged first, then apply T1–T7 as separate
   commits, so the diff against upstream stays readable.
4. Add the queue loop (claim `transcribe` jobs, heartbeat, retry) and the Storage reader.
5. Wire CI (`pytest`, `ruff`) and the `pnpm verify` rule.
6. To sync upstream later: diff the upstream `src/freefall/audio/` at a new commit against the recorded one, apply fixes by
   hand, and update `VENDORED.md`.

## 6. A later OS lane, without copying

If the ADR-V02 trigger ever fires (a customer's critical flow crosses an OS surface that CDP cannot reach), the
cheapest path is to **run Agent-vayu as it is** on the tester's computer and drive it through its own MCP server for
just those steps. Bhramastra's companion would then check the result itself (a DOM or API check after the step),
never Agent-vayu's own "ok". No code is copied for this, so this plan keeps the rest of Agent-vayu untouched for that day.
