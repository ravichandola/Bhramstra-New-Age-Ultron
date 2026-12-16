# Voice narration capture in a Chrome MV3 extension, turned into timestamped text (as of December 2026)

Research date: 2026-12-17. About 16 tool calls. Many pricing figures come from third-party comparison sites, not vendor pages; they are marked as such. Things known only from model background knowledge (cutoff mid-2026) and not checked against a fetched source are kept in Inferences or Gaps, never in Cited Findings.

## 1. Microphone access from an MV3 extension (side panel, offscreen document, extension page)

### Takeaway
The microphone permission belongs to the extension origin (`chrome-extension://<id>`). The permission prompt reliably appears only in a normal extension page opened as a full tab; popups, side panels and offscreen documents cannot show it. The pattern that works: a one-time "enable microphone" tab grants permission, then recording runs in an offscreen document (reason `USER_MEDIA`). That document lives independently of the side panel and of tab changes.

### Cited Findings
- The offscreen API lists a `USER_MEDIA` reason for "media streams from user media, such as getUserMedia()"; the manifest must declare the `"offscreen"` permission — [Chrome offscreen API reference](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- Lifetime: only `AUDIO_PLAYBACK` documents close after 30 s without audio; documents created for any other reason, `USER_MEDIA` included, have no lifetime limit — [Chrome offscreen API reference](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- An extension can have only one offscreen document at a time (split-mode incognito can have one per profile). Of the extension APIs, only `chrome.runtime` (messaging) is available inside it. It must be a bundled static HTML file and cannot be focused. `hasDocument()` arrived in Chrome 150 — [Chrome offscreen API reference](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- A Chromium Extensions group thread says the microphone permission "is attached to an origin, for an extension that would be chrome-extension://YOUR_EXTENSION_ID". getUserMedia from an extension page opened in a full tab shows the prompt, but the request "fails in an offscreen document" and "will also fail in the popup page and side panel page". The suggested workaround is to open an extension page as a full tab to request permission programmatically: "Once it is granted, the sidepanel can access it." — [chromium-extensions: Recording Mic/Audio from offscreen document](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/V09VMCLzvWM)
- In the official samples repo issue, a developer reports that an offscreen document can't ask for permission itself. Once consent existed from another context, `getUserMedia({ audio: true })` from the offscreen document returned a microphone stream — [GoogleChrome/chrome-extensions-samples issue #821](https://www.github.com/GoogleChrome/chrome-extensions-samples/issues/821)
- Guides describe the tab-based permission page as a "hack", with no officially documented flow — [freeCodeCamp / Palash Taneja: mic permissions and speech recognition in Chrome extensions](https://www.freecodecamp.org/news/handling-mic-input-permissions-and-speech-recognition-in-chrome-extensions-ff7e3ca84cb0/)
- A side panel that embeds a remote site in an iframe also needs `allow="microphone"` on the iframe. In one public bug report, a side-panel dictation button always showed "Microphone access is blocked" because that attribute was missing — [claudeissues.com #87905](https://claudeissues.com/issue/87905-bug-claude-in-chrome-side-panel-dictation-always-microphone-access-is-blocked-cl)
- Chrome's capture docs: when the popup closes, recording started there stops; recording from a content script with getDisplayMedia "will automatically end when the user navigates to a new page". Background recording that survives navigation is done in an offscreen document — [Chrome: Audio recording and screen capture](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)
- Since Chrome 116, a service worker can get a tabCapture stream ID after a user gesture and hand it to an offscreen document. This applies to tab audio, not the microphone — [Chrome: Audio recording and screen capture](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)
- Developers on the Chromium forum report odd "buzzing" when recording mic and tab audio together from an offscreen document — [chromium-extensions: Chrome record mic/tab audio, and got wired buzzing](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/a3grwBHR83s)

### Inferences
- Recommended architecture: (1) On first use, the side panel opens a `mic-permission.html` tab that calls `getUserMedia({audio:true})`, then stops the tracks and closes. (2) The service worker creates the offscreen document with reason `USER_MEDIA`. (3) The offscreen document captures audio with MediaRecorder or an AudioWorklet and streams chunks or text to the service worker or side panel over `chrome.runtime` messaging (or a long-lived port). Because the offscreen document isn't tied to the side panel or any tab, recording should continue when the side panel closes or the tester switches tabs. The offscreen reference implies this (no lifetime limit for USER_MEDIA) but doesn't say so in words; confirm in a spike.
- Capture in the side panel itself (once permission is granted) stops when the panel closes, so it is the wrong host for a long recording session.
- Content scripts run in the page's origin, so a mic request there would prompt for the website's origin, not the extension's, and would stop on navigation. Don't use them.
- Microphone needs no manifest permission (there is no "microphone" manifest permission for extensions; `audioCapture` was Chrome Apps only per old threads). Only `"offscreen"` is needed. Low confidence; confirm in a spike.
- Chrome shows its recording indicator (red dot or mic icon) while a stream is open. Testers should expect it.

### Gaps
- No official Chrome doc says plainly that the side panel cannot prompt for the microphone; the evidence is forum and GitHub reports (2023–2025). Behaviour may have changed by Chrome 14x–15x; test on current stable.
- I found no current Chromium bug ID tracking "permission prompt from side panel/offscreen".
- Behaviour when Chrome revokes the permission (site settings reset, enterprise policy `AudioCaptureAllowed` / `AudioCaptureAllowedUrls`) wasn't researched.

## 2. Web Speech API (SpeechRecognition) inside extensions

### Takeaway
SpeechRecognition is zero-cost and zero-setup, but in default mode it's a server-backed black box: no word timestamps, sessions that stop on their own, and the same permission problems in extension contexts. Since Chrome 139 there's an on-device mode (`processLocally = true`) with roughly 60 MB language packs, but I found no confirmation that Hindi or Hinglish packs exist. Treat it as a fallback or live-caption preview, not the system of record.

### Cited Findings
- Chrome's January 2025 Intent to Ship for on-device Web Speech: sites can check availability, install language packs and pick on-device or cloud. Packs are about 60 MB each on Windows, Mac and Linux; ChromeOS was to follow. Pack downloads use the same permission UI as the Translator API — [blink-dev: Intent to Ship: On-device Web Speech API](https://groups.google.com/a/chromium.org/g/blink-dev/c/VNOok2dbmHM)
- It shipped in Chrome 139 (August 2025) as `recognition.processLocally = true`, with `SpeechRecognition.available({langs, processLocally})` and `SpeechRecognition.install(...)`. States: available / downloadable / downloading / unavailable — [Chrome AI dev preview thread](https://groups.google.com/a/chromium.org/g/chrome-ai-dev-preview-discuss/c/Rlyc2uAsFCY); [New in Chrome 139](https://developer.chrome.com/blog/new-in-chrome-139?authuser=5); [MDN available()](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/available_static)
- MDN: when `processLocally` is false (the default), "the user agent can choose whether to do the processing locally or remotely"; when true, recognition "must be performed locally". MDN marks it experimental — [MDN processLocally](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally)
- caniuse lists Chrome support for `install()` with processLocally from 139 onward (through current 15x versions) — [caniuse](https://caniuse.com/mdn-api_speechrecognition_install_static_options_parameter_options_processlocally_parameter)
- The on-device packs are the SODA components (visible at `chrome://components`). More languages can be added through Live Caption language settings (a Chromium developer's forum comment, not official docs). In August 2025 on-device Web Speech was disabled on ChromeOS, and a Chromebook returned `language-not-supported` for en-US — [Chrome AI dev preview thread](https://groups.google.com/a/chromium.org/g/chrome-ai-dev-preview-discuss/c/Rlyc2uAsFCY)
- In August 2025 contextual biasing (`phrases`) wasn't shipped yet; Chrome had an Intent to Ship for "On-Device Recognition Quality" — [Chrome AI dev preview thread](https://groups.google.com/a/chromium.org/g/chrome-ai-dev-preview-discuss/c/Rlyc2uAsFCY); [blink-dev: Intent to Ship: Web Speech API: On-Device Recognition Quality](https://groups.google.com/a/chromium.org/g/blink-dev/c/P8P-x7AnC6I)
- Older Stack Overflow answers report `not-allowed` errors from webkitSpeechRecognition on chrome-extension:// pages; it only works after permission is granted from a full-tab page — [SO archive: webkitspeechrecognition not-allowed in chrome extension](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/66816914/webkitspeechrecognition-not-allowed-error-in-chrome-extension); [SO archive: web speech api inside chrome extension](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/49720986/web-speech-api-inside-chrome-extension)
- Edge documents its own SpeechRecognition implementation separately, which shows the backend differs by browser — [Microsoft Edge: speech recognition API](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/speech-recognition-api)

### Inferences
- Background knowledge, not checked against a source fetched this session: Chrome's default (non-local) webkitSpeechRecognition sends audio to Google's speech servers. It needs an internet connection and is free to the developer but has no SLA. Results give text plus a confidence score, with no word or segment timestamps; the app can only stamp `onresult` events with its own clock. Continuous sessions tend to end after silence or about a minute and must be restarted on `onend`. `lang = 'hi-IN'` is accepted in cloud mode. Code-mixed speech is typically returned in Devanagari or transliterated inconsistently.
- For privacy-minded customers, cloud-mode Web Speech is a third-party transfer to Google and must be disclosed (see section 5).
- Timestamp alignment with Web Speech is coarse (about ±1–2 s, from result event times). That may be enough to attach an utterance to "the actions around then", but not to word level.

### Gaps
- No official list of on-device Web Speech languages; I couldn't confirm whether hi-IN or a Hinglish pack exists for SODA. Check by calling `SpeechRecognition.available({langs:['hi-IN'], processLocally:true})` on current Chrome.
- No source confirms whether SpeechRecognition works inside an offscreen document (no user gesture, no visible UI). Needs a spike.
- No fetched primary source for the Google-server claim. The Chrome privacy whitepaper would be the citation to find.

## 3. Cloud speech-to-text options (timestamps, streaming, price, Hinglish)

### Takeaway
On Hinglish, independent and vendor-run benchmarks place ElevenLabs Scribe v2 and Sarvam (Saaras v3/v4, Saarika) at the top, and Deepgram generally well behind. OpenAI and Google weren't benchmarked in the sources found. Prices for batch transcription with word timestamps cluster around $0.15–0.36 per audio hour; streaming costs $0.22–1.02 per hour. The cheap, accurate design is: record locally, upload each segment or the whole session for batch transcription with word timestamps, and optionally stream for live captions.

### Cited Findings: Hinglish and Hindi accuracy
- Trelis "Tara" model card (2026; all systems measured by Trelis under one protocol: NFC normalization, lowercasing, punctuation removed, clips of 30 s or less), WER:
  - Code-switched Hinglish: CoSHE-500 conversational: Sarvam Saaras-v3 **11.25**, Scribe-v2 12.40, Tara 14.41. CS-FLEURS hi-en read: Scribe-v2 **7.57**, Tara 8.37, Sarvam 16.47. HiACC adult: Scribe-v2 12.87, Tara 12.93, Sarvam 13.16. HiACC child: Sarvam **10.10**, Tara 10.69, Scribe-v2 11.66.
  - Vistaar Hindi mean over 7 sets: Tara 12.06, Sarvam 12.32, Scribe-v2 13.79. IndicVoices-500: Sarvam 15.29, Tara 16.51, Scribe-v2 27.46.
  - English: Scribe-v2 best (FLEURS-en 2.93).
  - Tara is an open Whisper large-v3 fine-tune (1.55B parameters) — [Trelis/tara on Hugging Face](https://huggingface.co/Trelis/tara)
- Trelis notes that commercial APIs look worse on pure-Hindi references because they write English loanwords in Latin script and numbers as digits, which is a normalization artifact — [Trelis/whisper-hinglish-preview](https://huggingface.co/Trelis/whisper-hinglish-preview); [Trelis Substack: Whisper Hinglish](https://trelis.substack.com/p/whisper-hinglish)
- Specific Labs benchmark: on Hinglish, Scribe v2 8.1% WER, Deepgram 19.3% (from a fallback model), Sarvam saarika:v2.5 63.6% (probably a script or normalization mismatch; treat as suspect) — [Specific Labs STT benchmark](https://realswe.withspecific.com/benchmarks/speech-to-text)
- Voice of India benchmark (arXiv 2604.19151, Josh Talks, 2026; real-world Indian speech): Sarvam Audio first at 13.0% lattice WER, Scribe v2 20.4%, Deepgram Nova 3 67.8% — [arXiv 2604.19151](https://arxiv.org/pdf/2604.19151); [Voice of India blog](https://voiceofindiablogs.ai.joshtalks.com/)
- Gnani.ai internal telephony test (May 2026, a competitor's numbers): Sarvam Saarika v3.0 26.12%, Deepgram 35.20%, ElevenLabs Scribe v1 37.46% — [Gnani.ai research](https://www.gnani.ai/resources/research/the-rural-india-asr-problem-engineering-speech-recognition-for-background-noise)
- Soket AI (older model versions, dataset not released): Deepgram Nova 2 15.74%, Sarvam Saarika 2.5 56.84%, Scribe v1 71.27% on Hindi-English. Conflicts with the newer results above — [Soket AI Dhrith evaluation](https://docs.tensorstudio.ai/dhrith/evaluation-and-benchmarking)

### Cited Findings: Sarvam specifics
- Saaras v4 is the latest model: 23 languages (22 Indic plus English) with auto-detect. A `codemix` output mode keeps English words in Latin script and Indic words in native script. WebSocket streaming is advertised at under 250 ms (another page says under 150 ms). Headline price is about Rs 1.5 per minute after free credits (roughly Rs 90 per hour, about US$1 per hour at about 88 INR/USD; the conversion is mine). REST is limited to 30 s per request; Batch takes up to 2 h per file — [Sarvam speech-to-text](https://www.sarvam.ai/speech-to-text); [Sarvam docs: Saaras model](https://docs.sarvam.ai/api/getting-started/models/saaras.md); [Sarvam transcribe API reference](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe)
- Timestamp sources conflict: marketing says word-level timestamps in all modes; the API reference says REST returns chunk-level, not word-level, timestamps; Batch is diarized with timestamps — [Sarvam speech-to-text](https://www.sarvam.ai/speech-to-text); [Sarvam transcribe API reference](https://docs.sarvam.ai/api/speech-to-text/transcribe)

### Cited Findings: price and features (mostly third-party, December 2026)
- FutureAGI comparison (updated December 4, 2026):
  - OpenAI: gpt-transcribe batch about $0.27/h ($0.0045/min); gpt-live-transcribe about $1.02/h.
  - Deepgram: Nova-3 monolingual about $0.26/h, multilingual about $0.31/h; streaming about $0.29/h (promo); Flux multilingual about $0.47/h; Flux end-of-turn detection about 260 ms.
  - AssemblyAI: STT-3.7 $0.21/h, Universal-2 $0.15/h; realtime $0.45/h.
  - Google Chirp 3: $0.96/h standard ($16 per 1,000 min), $0.24/h above 2M min a month.
  - Azure: batch $0.18/h; standard real-time $1.00/h.
  - ElevenLabs: "Scribe v3" $0.20/h batch, Scribe v3 Live $0.22/h, about 150 ms median latency.
  - [FutureAGI: STT APIs in 2026](https://futureagi.com/blog/speech-to-text-apis-in-2026-benchmarks-pricing-developer-s-decision-guide/)
- Other aggregators: gpt-4o-transcribe about $0.36/h ($0.006/min); ElevenLabs Scribe v2 Realtime $0.39/h in most sources ($0.22/h in one); one source claims gpt-4o-transcribe and whisper-1 shut down on February 26, 2027 (unverified) — [Toolradar STT pricing](https://toolradar.com/guides/speech-to-text-api-pricing-compared); [Rework: 11 providers compared](https://resources.rework.com/tools/ai-data-infra/best-speech-to-text-apis-2026); [Giggy price comparison](https://giggy.ai/compare/cheapest-speech-to-text-api)
- Sources conflict on ElevenLabs model naming (Scribe v2 vs "Scribe v3") and on its realtime price ($0.22 vs $0.39/h) — [FutureAGI](https://futureagi.com/blog/speech-to-text-apis-in-2026-benchmarks-pricing-developer-s-decision-guide/) vs [Rework](https://resources.rework.com/tools/ai-data-infra/best-speech-to-text-apis-2026)

### Inferences
- Background knowledge (mid-2026), not re-verified this session:
  - Deepgram, AssemblyAI, ElevenLabs Scribe, Google STT v2/Chirp, Azure and OpenAI `whisper-1` (`timestamp_granularities=["word","segment"]`) all return word-level start and end times in batch.
  - OpenAI's gpt-4o-transcribe family historically did not return word timestamps (text only, or streaming deltas), which hurts alignment.
  - Deepgram's Hindi and code-switching coverage depends on model (Nova-2 `hi`, Nova-3 multilingual).
  - Azure supports `hi-IN` with word-level offsets.
- Scale check: a 30-minute narrated session costs about $0.08–0.18 batch at mainstream rates, so cost doesn't decide the choice. Hinglish accuracy, timestamps and privacy do.
- Short list: ElevenLabs Scribe (best English and read Hinglish, word timestamps, cheap) and Sarvam Saaras (best conversational Hinglish and Indic, Indian data residency attractive to Indian customers, but timestamp granularity on REST is uncertain and price is higher). Run a 30-minute in-house test set of real tester narration (UI jargon such as "folder", "dropdown", "toast") before choosing.
- For zero setup, a server-side proxy (Supabase Edge Function or the companion) must hold the vendor API key; never ship keys in the extension. Streaming needs WebSocket relay or short-lived tokens. Deepgram, AssemblyAI and ElevenLabs offer temporary-token endpoints; OpenAI realtime has ephemeral keys (background knowledge).

### Gaps
- Vendor pricing pages weren't fetched directly (call budget); every price is from 2026 aggregators and must be re-checked.
- No benchmark found that compares OpenAI gpt-4o-transcribe or gpt-transcribe, Google Chirp 3, AssemblyAI or Azure on Hinglish.
- I couldn't confirm whether Sarvam's streaming API returns word timestamps.
- Data retention and zero-retention options per vendor (important for privacy) weren't researched.

## 4. On-device transcription in the browser (Whisper via transformers.js, WebGPU, whisper.cpp WASM, Moonshine)

### Takeaway
It's feasible in an offscreen document with transformers.js (WebGPU with WASM fallback), with real trade-offs: CSP friction (`wasm-unsafe-eval`, ONNX worker threads), downloads of tens to hundreds of MB, and weak Hinglish quality from small multilingual models. Moonshine is fast but English-only. A strong Hinglish model (for example the Whisper-large-v3 fine-tune "Tara", 1.55B parameters) is too big for most testers' laptops in-browser. On-device makes sense as a privacy tier, not the default.

### Cited Findings
- Transformers.js runs Whisper through the `automatic-speech-recognition` pipeline with `{ device: "webgpu" }` and falls back to WASM when WebGPU is unavailable — [Transformers.js WebGPU guide](https://huggingface.co/docs/transformers.js/guides/webgpu)
- Hugging Face publishes an official guide to transformers.js in a Chrome extension — [HF blog: Transformers.js in a Chrome extension](https://huggingface.co/blog/transformersjs-chrome-extension)
- Developers move transformers.js out of the MV3 service worker into an offscreen document; the service worker only creates the document and routes messages — [DEV: moving the transformers.js pipeline into an offscreen document](https://dev.to/sathiyasenpai/why-i-moved-my-transformersjs-pipeline-out-of-the-chrome-mv3-service-worker-and-into-an-offscreen-1kk4)
- CSP: ONNX Runtime Web spawns worker threads and fetches extra WASM files, so `wasm-unsafe-eval` alone may not be enough. Workarounds: bundle the WASM files and point `ort.env.wasm.wasmPaths` at `chrome.runtime.getURL(...)` (with `web_accessible_resources`), or run inference in a sandboxed iframe — [Medium: transformers.js / ONNX Runtime WebGPU in Chrome extension](https://medium.com/@GenerationAI/transformers-js-onnx-runtime-webgpu-in-chrome-extension-13b563933ca9); [Medium: practical patch for MV3](https://medium.com/@vprprudhvi/running-transformers-js-inside-a-chrome-extension-manifest-v3-a-practical-patch-d7ce4d6a0eac)
- Extension developers hit WASM out-of-memory errors downloading models of about 500 MB — [chromium-extensions: WASM OOM with 500MB models](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/-4CNcu5bUGA)
- Whisper expects 16 kHz mono Float32 PCM — [OpenReplay: AI captions in browser](https://blog.openreplay.com/add-video-captions-ai-browser/)
- Moonshine runs in-browser through transformers.js with WebGPU or WASM fallback, and ships MoonshineJS for real-time streaming STT in the browser. Moonshine v2 adds a streaming encoder for latency-critical use — [moonshine-web README](https://huggingface.co/spaces/webml-community/moonshine-web/blob/main/README.md?code=true); [MoonshineJS README](https://unpkg.com/@moonshine-ai/moonshine-js@0.1.29/README.md); [Moonshine v2 paper arXiv 2602.12241](https://arxiv.org/pdf/2602.12241); [usefulsensors/moonshine](https://github.com/usefulsensors/moonshine)
- Tara (open Whisper large-v3 fine-tune for Hindi and Hinglish, 1.55B parameters) matches commercial APIs on Hinglish benchmarks (CS-FLEURS 8.37 WER) — [Trelis/tara](https://huggingface.co/Trelis/tara)

### Inferences
- Background knowledge (not re-verified):
  - Whisper sizes: tiny 39M, base 74M, small 244M, medium 769M, large-v3 1.55B, large-v3-turbo 809M.
  - The q4/q8 ONNX downloads run from about 40 MB (tiny) and about 250 MB (small) to about 500–800 MB (turbo).
  - Whisper tiny and base are poor at Hindi and code-mixed speech; small is mediocre; turbo or large is needed for usable Hinglish.
  - Original Moonshine models are English-only (later community and "Flavors" variants cover a few other languages; Hindi uncertain).
  - whisper.cpp WASM runs on CPU and is slower than WebGPU for larger models.
- Chrome Web Store packages are capped at about 2 GB, but shipping models in the bundle is impractical. Download them on first use into Cache Storage or OPFS (an extension can use `unlimitedStorage`). That is a big download for "near-zero setup".
- Whisper's word timestamps (cross-attention DTW, `return_timestamps: 'word'` in transformers.js) work but are less precise than commercial APIs. Segment timestamps are fine for attaching an utterance to UI actions.
- Running a large model alongside a recorded page may slow the page under test (GPU contention), which matters for a testing tool.

### Gaps
- No benchmark found for Whisper or Moonshine latency inside an extension offscreen document on typical tester hardware.
- No browser-ready (ONNX/WebGPU) export of a Hinglish fine-tune such as Tara found; quantized quality is unknown.
- Whether Chrome's built-in AI APIs (Prompt API with audio input / Gemini Nano multimodal) offer an on-device transcription path in late 2026 wasn't researched.

## 5. Chrome Web Store policy: microphone use and sending audio to third parties

### Takeaway
No microphone-specific store rule was found. Voice recordings are user data under the general User Data policy, so the extension needs: use limited to its single purpose; a privacy policy naming audio collection and any STT vendor; prominent in-product disclosure and consent before capture (a store listing or privacy policy alone isn't enough); HTTPS/WSS transmission; accurate privacy-practice declarations in the developer dashboard. Local-only processing still has to be disclosed.

### Cited Findings
- Limited Use: extensions may collect, use or transmit user data only as needed for their disclosed single purpose — [CWS Limited Use policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use.md.txt)
- The extension's website or privacy policy must affirmatively state compliance with the Limited Use requirements — [CWS user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq.md.txt)
- Data handled only on the device still has to be disclosed — [CWS user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq.md.txt)
- Prominent disclosure and consent must happen in the product's UI; a store listing, or a disclosure only in a privacy policy or terms of service, isn't enough — [CWS Updated Privacy Policy & Secure Handling Requirements](https://developer.chrome.com/docs/webstore/user_data?hl=de); [CWS user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq.md.txt)
- User data must be transmitted securely (HTTPS/WSS) and encrypted at rest — [CWS user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq.md.txt)

### Inferences
- Practical checklist:
  - First-run consent screen in the side panel: "Narration records your microphone while you record a test; audio is sent to <vendor> for transcription and kept for N days", with an off switch.
  - Privacy policy naming the STT sub-processor(s).
  - Dashboard data categories: "personal communications" or "user activity" (audio and voice).
  - Per-session opt-in, never always-on.
  - Admin-level switch in the Console so organisations can disable narration or force on-device processing. This fits the existing feature-access model; enforcement belongs server-side, in the Edge Function proxy.
  - Testers may narrate sensitive data shown on screen, so apply redaction and retention policies to transcripts as well as screenshots.
- Indian customers may care about the DPDP Act 2023 and data residency, which favours Sarvam (India-hosted) or on-device processing. Not researched in depth.

### Gaps
- I couldn't find which exact data-category checkbox the CWS dashboard expects for voice audio.
- I didn't verify whether reviewers apply extra scrutiny to extensions that use the microphone.

## 6. Best practices for aligning transcript segments to UI event timestamps

### Takeaway
Use one monotonic clock across contexts (`performance.timeOrigin + performance.now()`, or `Date.now()` when skew is acceptable). Record the wall-clock time at which audio capture actually started. Convert every STT word or segment offset (relative to the start of the audio) into absolute time as `audioStartEpochMs + offsetMs`, then attach each utterance to the UI events inside its window, with a small lead and lag tolerance.

### Cited Findings
- Whisper processes 16 kHz mono PCM, so offsets are relative to the first sample fed to the model — [OpenReplay](https://blog.openreplay.com/add-video-captions-ai-browser/)
- The offscreen document talks to the rest of the extension only through `chrome.runtime` messaging, so timestamps must travel in messages rather than shared state — [Chrome offscreen API reference](https://developer.chrome.com/docs/extensions/reference/api/offscreen)

### Inferences
These come from engineering reasoning and platform knowledge; no single fetched source covers them.
- **Clock source.** Content scripts, the side panel, the offscreen document and the service worker each have their own `performance.timeOrigin`. Compute `performance.timeOrigin + performance.now()` in each context to get comparable epoch milliseconds with sub-millisecond precision and no wall-clock jumps inside a session. Plain `Date.now()` is simpler and usually within a few ms across contexts on one machine, but can jump on NTP adjustment. Store one representation (epoch ms) on every event.
- **Audio start anchor.** Take the timestamp at the first data, not at `getUserMedia()` resolution or `MediaRecorder.start()`: the first `dataavailable` (minus its chunk duration), or better, the first AudioWorklet `process()` call. AudioWorklet also gives `currentTime` and `AudioContext.getOutputTimestamp()` for mapping audio time to `performance.now()`. MediaRecorder start latency can be 50–300 ms.
- **Chunking.** If audio is uploaded in segments (for example every 15–30 s, or by voice-activity detection), record each segment's absolute start time and add it to that segment's relative word offsets. Overlap chunks by about 1 s and deduplicate words, or split on silence using voice-activity detection (Silero VAD runs in the browser), so no word is cut.
- **Pauses.** If recording is paused, keep a list of (audioOffset, wallClock) anchor points, or restart a segment on resume, so offsets don't drift.
- **Attaching to actions.** People narrate a little after acting ("duplicate folder names are not allowed" comes after the error toast) and sometimes before ("now I'll click save"). Attach each utterance to events in [utterance start − about 2 s, utterance end + about 1 s], or to the nearest preceding event. Show it on the timeline and let the tester drag to re-attach. Keep word-level times so a later model pass (an LLM) can make finer attachments.
- **Live and final.** Show streaming partials or Web Speech interim results for feedback, then replace them with the batch transcript (better accuracy and timestamps) when the session ends. Keep the raw audio (opus/webm) locally in IndexedDB (Dexie) until transcription succeeds, so a service worker restart or network drop loses nothing; this matches the MV3 rule to keep state in storage.

### Gaps
- No primary source found that measures MediaRecorder start latency or cross-context clock skew in Chrome extensions; both should be measured in a spike.
- No open-source extension found doing narration-to-action alignment to copy from.
