# Screen-level (computer-use) agents vs DOM/browser-level agents for web testing (as of 17 Dec 2026)

Research scope: whether a screen-level agent (for example the open-source Freefall, or OpenAI Skydive) adds value next to an in-browser DOM tester. Sources were gathered on 2026-12-17. Most leaderboard numbers are self-reported by vendors, and the aggregators were last updated in Aug–Oct 2026. Dates are given where known.

## 1. Latest benchmark results: screen/vision agents vs DOM/accessibility agents

### Takeaway
Frontier models used as screen agents now score above the human baseline (~72%) on OSWorld-Verified, at 85–90% (self-reported, mid/late 2026). On live-web benchmarks (Online-Mind2Web), DOM-first browser agents and native computer-use models both claim 90%+. The judges differ and the results are self-reported, so no clean head-to-head shows that vision beats DOM, or the other way round, *for web tasks*. The headline OSWorld wins are on desktop/OS tasks, where no DOM exists.

### Cited Findings
**OSWorld / OSWorld-Verified (desktop OS tasks, screenshot-based):**
- Steel.dev OSWorld board (last updated 2026-10-11): Qwen3.8-Max 86.1%; Claude Mythos Preview 85.4%; Claude Mythos 5 85.0%; Claude Fable 5 85.0%; Claude Opus 4.8 83.4%; MiMo-V2.6-Pro 82.0%; Claude Sonnet 5 81.2%; GPT-5.4 75.0%. Nearly all are self-reported. Claude 5 rows use 100 max steps and many rows give no step budget, so "direct comparisons are unreliable". OpenAI Operator (CUA) is listed at 32.6% (from the Agent S2 paper at 50 steps). — [Steel.dev OSWorld leaderboard](https://leaderboard.steel.dev/leaderboards/osworld.md)
- A Yutori page dated 2026-08-07 reportedly has "Intelligence-Indeed Agent" at 90.2% on the full OSWorld-Verified board. The human baseline is ~72% (72.36% on the 369-task set). — [Yutori OSWorld-Verified](https://yutori.com/leaderboards/osworld-verified.md) (seen via a search snippet only; the page body was not fetched); [BenchLM](https://www.benchlm.ai/benchmarks/osworld-verified) lists Qwen3.8 Max 86.1% as of 2026-10-29
- OpenAI Skydive (Dec 2026): accuracy on OSWorld 2.1 is "similar to GPT-6.1 Terra in existing computer use", with average time per task ~2 min vs 11 min before. OpenAI gave no absolute accuracy figure. — [OpenAI: Meet Skydive](https://openai.com/index/meet-skydive/)

**Online-Mind2Web (300 live-web tasks, 136 sites):**
- Steel.dev board (updated 2026-10-11): Browser Use Cloud (bu-max) 97.0% (self-reported, custom agentic judge built on the Claude Agent SDK); GPT-5.4 Native Computer Use 93.0% (OpenAI, screenshot-based judge, raw data not public); ABP + Claude Opus 4.6 90.53% (all 300 results published); TinyFish 90.0%; UI-TARS-2 (native GUI agent) 88.2%; ChatGPT Atlas Agent Mode 71.0%; Gemini 2.5 Computer Use 69.0%; Stagehand (Gemini 2.5 CU) 65.0%; OpenAI Operator 61.3% (from the academic paper); Claude Computer Use 3.7 56.3%; Browser Use (gpt-4o, 2025) 30.0%. The page warns that judges differ and the scores are not directly comparable. — [Steel.dev Online-Mind2Web](https://leaderboard.steel.dev/leaderboards/online-mind2web.md)
- The original Online-Mind2Web paper ("An Illusion of Progress?", OSU NLP, 2025) found that most agents of that time did no better than the early-2024 SeeAct baseline. Operator, at ~61%, was one of the few that did. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)
- Princeton HAL (a cost-aware, independently run board): the top verified entry is SeeAct + GPT-5 Medium at 42.3%. This is far below the vendor self-reports, which suggests big harness/judge effects. — [HAL Online Mind2Web](https://hal.cs.princeton.edu/online_mind2web) (via search summary)

**ScreenSpot-Pro (GUI grounding only, not task completion):**
- BenchLM snapshot (2026-07-29): Claude Opus 4.8 87.9%, GPT-5.4 85.4%, Gemini 3.1 Pro 84.4%. One system card (2026-06-09) claims 93.0% with tools and 79.3% without. LLM-Stats says all of its 20 rows are self-reported. — [BenchLM ScreenSpot-Pro](https://benchlm.ai/benchmarks/screenspot-pro); [LLM-Stats](https://llm-stats.com/benchmarks/screenspot-pro); [Benchmarklist](https://benchmarklist.com/benchmarks/screenspot_pro/)

### Inferences
- The leap in screen-agent accuracy is real, but it is measured mostly on desktop apps (LibreOffice, OS settings). For web apps, DOM-first agents reach comparable claimed accuracy at a fraction of the latency (see section 2).
- Self-reported numbers with custom judges sit 20–50 points above independently run boards (HAL). Treat any single number as an upper bound.

### Gaps
- I found no current (2026) WebArena, VisualWebArena or WebVoyager leaderboard numbers. The aggregator I fetched carried none, and I did not reach a primary leaderboard for them.
- I found no independent benchmark that runs the same model in vision mode and in DOM mode on the same web tasks in 2026.
- Playwright MCP has no published benchmark score that I could find.
- UI-TARS and Gemini Computer Use are missing from the Steel OSWorld board, so I have no current OSWorld numbers for them.

## 2. Per-step latency and cost: vision vs DOM

### Takeaway
Vision agents are consistently slower and more token-hungry. Each screenshot costs ~1,000–1,800 input tokens (Claude) and adds ~0.8 s of inference. One controlled 2026 case study measured ~45x more input tokens and ~50x more wall-clock time for a vision agent than for a structured/API path. Model inference, not screen capture, dominates the latency.

### Cited Findings
- Claude computer use: each screenshot costs "roughly 1,000–1,800 input tokens". Newer models accept up to 2,576 px on the long edge / 4,784 visual tokens. Recommended resolutions for web apps are 1280x800 or 1366x768, and above 1920x1080 should be avoided. Retina Macs capture at DPR 2 and must be downscaled. The reference loop waits 0.5 s after each click. — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Browser Use (Oct 2025): BU 1.0 averages ~3 s per step, mainly with DOM input. Each screenshot adds ~0.8 s of LLM latency. Average Online-Mind2Web task time: BU 1.0 68 s vs Gemini 2.5 Computer Use 225 s, Claude Sonnet 4.5 285 s, Claude Sonnet 4 295 s, OpenAI CUA 330 s. Vendor-authored. — [Browser Use: Speed matters](https://browser-use.com/posts/speed-matters)
- Reflex case study (2026-04-27), an admin-panel task: the vision agent (Claude Sonnet via browser-use 0.12, vision mode) took 53 ± 13 steps, 1003 ± 254 s and 550,976 input tokens. The structured-API agent (Sonnet) took 8 calls, 19.7 s and 12,151 input tokens, about 45x fewer tokens. The vision agent also *failed* without help (accepted 1 of 4 reviews and never paginated), and its run-to-run spread was large (749–1257 s, 43–68 steps). — [Reflex blog](https://reflex.dev/blog/computer-use-is-45x-more-expensive-than-structured-apis/). Note: this compares vision with an API path, not with a DOM agent.
- OSWorld-Human (Abhyankar, Qi, Zhang; v1 Jun 2025, v2 May 2026): large-model calls for planning/reflection cause most of the latency. Later steps can take 3x longer than early ones. The best agents take 1.4–2.7x more steps than humans, and tasks take "tens of minutes" vs a few minutes for humans. — [arXiv 2506.16042](https://arxiv.org/abs/2506.16042v1)
- OpenAI Skydive (announced Dec 2026) cuts response time by streaming continuous video instead of screenshot turns. OpenAI claims 17x faster (Default tier) and 26x faster (Fastest tier) than GPT-6.1 Terra's existing computer use, and ~2 min vs 11 min per OSWorld 2.1 task. OpenAI notes it is "still bounded by how quickly apps and websites respond". Vendor claims, not independently verified. — [OpenAI: Meet Skydive](https://openai.com/index/meet-skydive/); [TechSpot](https://techspot.com/news/114962-openai-skydive-chatgpt-operate-computer-but-time-20x.html)
- Freefall uses the same idea: it streams only changed frames and runs instant commands ("scroll down", "next tab") in ~1 ms with no model call. Its optional pointer-model lane takes ~0.95 s per step on an M1 Pro. It logs six timing clocks per action. Published cross-model latency benchmarks are still on its roadmap. — [Freefall README](https://github.com/walidboulanouar/freefall)
- Unverified practitioner claims: a screenshot action takes 2–7 s vs 20–100 ms for a DOM action, and computer use burns 30–50x more tokens. — [DEV: DOM control vs screenshots](https://dev.to/m13v/how-ai-agents-actually-see-your-screen-dom-control-vs-screenshots-explained-41) (not a measured benchmark)

### Inferences
- For a web-testing product that already runs on the DOM, adding a screen agent for steps the DOM can do would raise cost per run by roughly an order of magnitude and slow it down several-fold. It is defensible only for steps the DOM cannot reach.
- Streaming designs (Skydive, Freefall) narrow the latency gap for interactive "voice mode" use. They do not narrow the token/privacy cost of sending pixels.

### Gaps
- I found no dollar-per-task comparison of vision and DOM agents on identical web tasks in 2026.
- No independent measurements of Skydive or Freefall latency exist yet.

## 3. Freefall and OpenAI Skydive: capabilities, maturity, platforms, adoption

### Takeaway
Skydive is OpenAI's closed macOS-only ChatGPT feature (announced Dec 2026, Pro/Business Premium, no API mentioned). Freefall is a two-day-old MIT clone with very high but anomalous adoption numbers. It is macOS 14+ on Apple silicon only, has unsigned builds, Windows/Linux in preview and many open reliability bugs. Freefall is not yet mature enough to build a product feature on.

### Cited Findings
**OpenAI Skydive:**
- A voice/text computer-control interface in the ChatGPT macOS desktop app, with Windows "soon". It is built on the GPT-6 family (benchmarks use GPT-6.1 Terra). It runs on continuous video and audio instead of screenshots. The user can interrupt by moving the mouse or pressing Esc twice. It pauses for review before sending messages or permanently deleting files. — [OpenAI: Meet Skydive](https://openai.com/index/meet-skydive/)
- Availability: Pro users outside the EEA/UK/Switzerland and Business Premium globally. Usage draws on ChatGPT/Codex limits (e.g. Pro 100 ≈ 5 h/week, Pro 500 Default ≈ 25 h/week). The page does not mention API access. — [OpenAI: Meet Skydive](https://openai.com/index/meet-skydive/)
- Announced 2026-12-14 per press coverage. — [Unite.AI](https://www.unite.ai/openai-rolls-out-skydive-for-faster-computer-control-on-macos/); [MacStories](https://www.macstories.net/stories/openais-skydive-redefines-computer-use-again/)

**Freefall (github.com/walidboulanouar/freefall), GitHub API, queried 2026-12-17:**
- Repo created **2026-12-15**, last push 2026-12-16. **17,017 stars, 3,043 forks, 1,091 open issues+PRs, 12 contributors**, MIT, Python. One release: **v0.2.0 (2026-12-15)**. — [GitHub API / repo](https://github.com/walidboulanouar/freefall)
- Description: "The #1 open-source alternative to OpenAI Skydive. Talk, it clicks." A voice and screen agent for macOS that works with any model (OpenAI, Anthropic, Gemini, OpenRouter, Ollama/LM Studio/vLLM, or a ChatGPT plan via Codex CLI). — [Freefall README](https://github.com/walidboulanouar/freefall)
- Architecture: a ScreenCaptureKit stream (changed frames only, downscaled) and voice feed a planner model that writes one command per line (click/type/press/drag/scroll). A fast "decision model" answers bounded questions (for me? done? risky?). A safety gate sits before an executor that posts OS mouse/keyboard events. It has an MCP server (`freefall mcp`, stdio or HTTP with a bearer token) so Claude Code, Codex or Cursor can watch the screen and send commands. Modes: Dry-run, Background, Drive, Guide. It asks before send/delete/pay/password. — [Freefall README](https://github.com/walidboulanouar/freefall)
- Platforms: macOS 14+ on Apple silicon. Intel Macs are not supported. Windows (unsigned MSI) and Linux (AppImage) are "in preview… expect rough edges". The macOS DMG is not signed or notarized (Gatekeeper override needed). — [Freefall README](https://github.com/walidboulanouar/freefall)
- Open issues show reliability gaps: "Background `type` can report ok while nothing was typed" (#214); a Windows `type` that corrupts text "while returning ok=true" (#939); "MCP status can report a stopped task as done after the brain process restarts" (#1159); "App not running smoothly on mac" (#544); non-streaming models with "high latency / low success rate" (#832). There is also an open feature request for a "Browser lane: act on web pages through the browser's DevTools protocol (opt-in)" (#135). — [Freefall issues](https://github.com/walidboulanouar/freefall/issues)

### Inferences
- **The adoption signals look anomalous.** 17k stars, 3k forks and issue numbers above 1,200 within ~2 days of repo creation is far beyond normal organic growth. A sponsor banner appears at the top of the README. The numbers may reflect viral attention after the Skydive news, or inflation. Do not treat them as evidence of maturity.
- Freefall's own "browser lane via DevTools protocol" request (#135) suggests that its users also find pixel control weak for web pages. That is the layer the extension already covers.
- Silent false success (`ok=true` with nothing typed) is disqualifying for a *testing* tool, where a false pass is the worst outcome.

### Gaps
- I did not verify star history (a gradual vs instant pattern) or the provenance of v0.2.0, and I found no independent reviews or HN discussion of Freefall.
- No public Skydive API or SDK was found, so it cannot be embedded in a third-party product.

## 4. Which testing scenarios genuinely need screen-level control

### Takeaway
Most "you need the screen" cases in browser testing are already covered by Playwright/CDP: file uploads, JS dialogs, permissions, and extension pages and service workers. Screen control is genuinely needed only for surfaces outside the page and outside CDP's reach: OS-native dialogs and auth prompts (Keychain, Touch ID, OS-level SSO/passkey sheets), browser chrome such as the toolbar extension popup or omnibox, and other desktop apps in a cross-app flow. Canvas/WebGL needs *vision* (screenshots + coordinates), which can still be done inside the browser without OS control.

### Cited Findings
- File uploads: Playwright `locator.setInputFiles()` takes paths or in-memory buffers. For dynamically created inputs, handle the `page.on('filechooser')` event and call `fileChooser.setFiles()`. The native OS picker never has to be operated. — [Playwright: Input](https://playwright.dev/docs/input)
- Chrome extensions: Playwright loads unpacked extensions in Chromium via `launchPersistentContext` with `--load-extension`, can run headless (the `chromium` channel), reaches the MV3 service worker through `context.serviceWorkers()`, and opens `chrome-extension://<id>/popup.html` directly. Limitations: branded Chrome and Edge removed the side-load flags, and MV3 workers suspend after ~30 s ("Service worker restarted" errors). — [Playwright: Chrome extensions](https://playwright.dev/docs/chrome-extensions)
- Permissions (geolocation, notifications, clipboard and so on) are granted programmatically with `browserContext.grantPermissions()`, and JS dialogs (alert/confirm/prompt) are handled with `page.on('dialog')`. — [Playwright BrowserContext API](https://playwright.dev/docs/api/class-browsercontext#browser-context-grant-permissions); [Playwright Dialogs](https://playwright.dev/docs/dialogs) (standard Playwright APIs, not re-fetched in this session)
- Freefall acts through OS mouse/keyboard events plus macOS Accessibility text, so it can reach any app, including native dialogs. It never reads password fields. — [Freefall README](https://github.com/walidboulanouar/freefall)
- Anthropic warns that dropdowns and scrollbars are "tricky" with mouse movements, and that click misses come from small targets or detail lost in downscaling. — [Anthropic computer use docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)

### Inferences
- **A content-script tester cannot reach** the toolbar popup as the user opens it, permission prompt bubbles drawn by browser chrome, the native file picker, HTTP basic-auth dialogs, OS passkey/WebAuthn sheets, or downloads opened in other apps. A screen agent can. For an *in-extension* tester, the cheaper alternative for most of these is `chrome.debugger` (CDP) from the extension itself. For example, CDP can set files on an input and handle JS dialogs, and `chrome.permissions` / settings can be preset in test profiles. (This is an inference. I did not verify the coverage of the chrome.debugger API in this session.)
- **Canvas/WebGL apps** (maps, design tools, games, charts) have no useful DOM. A vision model looking at `chrome.tabs.captureVisibleTab` screenshots and clicking by coordinates inside the page covers them without OS-level control or full-screen streaming.
- **Desktop apps and cross-app flows** (for example email-verification links in the Mail app, or a desktop companion) are the one area where a screen agent is irreplaceable. They are out of scope for a web-testing extension.

### Gaps
- I found no published survey of how often real web test suites hit OS-native surfaces.
- I did not verify which WebAuthn/passkey flows Chrome's virtual authenticator (CDP WebAuthn domain) can simulate.

## 5. Determinism and flakiness for regression testing; hybrid approaches

### Takeaway
Vision agents are non-deterministic (variable step counts and paths, silent false success), so they are poor regression oracles. The industry pattern in 2025–26 is hybrid: AI explores or authors, deterministic code replays, and AI heals only locators, under review.

### Cited Findings
- The Reflex vision runs varied from 43 to 68 cycles and 749 to 1257 s on the same task. The structured path made the same 8 calls every time, with input tokens varying by ±27. — [Reflex blog](https://reflex.dev/blog/computer-use-is-45x-more-expensive-than-structured-apis/)
- Claude "sometimes acts as if its actions succeeded without explicitly checking their results", and it "clicks the wrong element" when elements look alike. — [Anthropic computer use docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Freefall reports false `ok` on typing (#214, #939) and false "done" after a restart (#1159). — [Freefall issues](https://github.com/walidboulanouar/freefall/issues)
- Playwright 1.56 Test Agents: a *planner* explores the app and writes a Markdown plan, a *generator* writes ordinary Playwright test files while checking selectors live, and a *healer* repairs failing tests. — [Playwright: Test agents](https://playwright.dev/docs/test-agents)
- Practitioner guidance: the healer should change only locators, never assertions, and its diffs should be reviewed before merging. — [camoa dev guide](https://camoa.github.io/dev-guides/testing/ai-test-generation/ai-testgen-playwright-test-agents/); [Tessl registry](https://tessl.io/registry/testland/playwright-agents)
- Browser Use and Notte recommend DOM by default, with screenshots only when visual context is needed. — [Browser Use: Speed matters](https://browser-use.com/posts/speed-matters); [Notte glossary](https://www.notte.cc/glossary/ai-browser-agents/how-does-a-browser-agent-perceive-a-page-vision-vs-dom)

### Inferences
- In a product that records manual tests and replays them, a screen agent fits at most as an *exploration/authoring* aid whose output is turned into deterministic DOM steps. It should not be the replay engine.
- Coordinate-based replay breaks with resolution, DPR (Retina), theme and layout changes. DOM selectors survive those.

### Gaps
- I found no 2026 quantitative flake-rate study comparing vision-agent and scripted replays.

## 6. Privacy implications of streaming the full screen to model providers

### Takeaway
Screen agents send everything visible (other apps, notifications, secrets on screen) to the model provider. Vendors mitigate this with no-retention claims, single-app "private" modes and local models. A DOM agent limited to the tab under test exposes far less.

### Cited Findings
- Skydive: screen images, video and audio are "never stored or retained". But if safety checks flag a concern, OpenAI may keep a transcript, a text summary of the screen and an action record. It is not offered in the EEA, UK or Switzerland at launch. — [OpenAI: Meet Skydive](https://openai.com/index/meet-skydive/)
- Freefall: by default it sends "every window on the display you use" plus voice and the accessibility text of the active app (never password fields) to the chosen provider, once per planning turn. "Private mode" sends only one app's windows (the rest black). `--exclude-app` hides apps from capture. Local Whisper keeps voice on the device, and a local model keeps everything local. It sends no telemetry. — [Freefall README](https://github.com/walidboulanouar/freefall)
- Anthropic recommends a dedicated VM or container with minimal privileges, keeping sensitive data and logins away from the model, domain allowlists, and human confirmation for consequential actions. It warns that the model may follow instructions found in on-screen content (prompt injection), and asks products to obtain end-user consent before enabling computer use. Screenshots are captured client-side, and the tool is ZDR-eligible. — [Anthropic computer use docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)

### Inferences
- For a team product, full-screen streaming from testers' own Macs widens data exposure (customer data in other windows, chat notifications, password managers) and adds a GDPR/consent burden. It would need a per-app capture limit, local-model options and admin controls, at minimum.
- Page content is itself a prompt-injection channel for both DOM and vision agents. But a screen agent with OS-level input can act outside the browser sandbox, so a successful injection does more damage.

### Gaps
- I found no independent audit of Skydive's or Freefall's data handling.
