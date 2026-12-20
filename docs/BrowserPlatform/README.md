# Browser platform

Five shared pieces that let Bhramastra watch, hook and replay a browser properly. They are built as their own plan,
**in parallel with the [API Workbench](../Workbench/README.md)**, and they are the foundation the
[security module](../Security/README.md) needs before it starts. The recorder, Deep scan, the AI Tester and the
Workbench use them too.

**Status:** plan (21 December 2026). Nothing here is built.

## 1. Why a separate plan

| Option | Why not, or why |
| --- | --- |
| Inside the Workbench plan | The Workbench is an API client. These pieces are about the browser and the companion's replay; mixing them would slow the Workbench and blur its ownership |
| Inside the security module | Security would build its own CDP layer and replay, and nobody else would benefit. Two layers would drift apart |
| **Own plan, beside the Workbench (chosen)** | One owner, shared code, finished before security needs it, useful to four features on the way |

## 2. The pieces

| # | Piece | Problem today | Result | Used by |
| --- | --- | --- | --- | --- |
| C1 | Debugger attach broker | [diagnosticsSession.ts](../../src/agent/diagnosticsSession.ts) and [browserCdpTelemetry.ts](../../src/scan/browserCdpTelemetry.ts) each call `chrome.debugger.attach`; a second attach to the same tab fails | One attach per tab, shared by every feature | AI Tester, in-Chrome Deep scan, capture (C2), security |
| C2 | Capture core | The [network tracker](../../src/collector/networkTracker.ts) only counts requests in flight; nothing keeps requests, responses or scripts | Exchanges and scripts of recorded tabs, stored locally with caps and expiry, linked to steps | Workbench R3 (step → API operation), failure diagnosis, security |
| C4 | Page hook library | The network tracker and the [page hooks](../../src/collector/pageHooks.ts) are separate scripts with their own loaders | One page-world loader with modules, switched on per feature | Recorder (network, dialogs), security (sinks) |
| C3 | Step-level journey driver | [replay.ts](../../server/scan/replay.ts) turns a recording into one Playwright spec and runs it whole | Open as an identity, run to step *n*, stop, hand over the page | Re-run a failed test to its failing step, AI Tester, security probes |
| C5 | Session export | Saved logins exist only for companion suites ([auth.ts](../../server/scan/suite/auth.ts)) | Turn a signed-in tab into a companion storage state and a Workbench "browser session" auth profile | Workbench sends, suites without a login script, security identities |

## 3. Timeline beside the Workbench

```mermaid
flowchart LR
  subgraph Workbench
    R0["R0"] --> R1["R1 Client"] --> R2["R2 Regression"] --> R3["R3 Evidence"]
  end
  subgraph Platform["Browser platform"]
    P0["P0 Spikes"] --> P1["P1: C1, C4, C2"] --> P2["P2: C3, C5"]
  end
  P1 -->|"C2 traffic per step"| R3
  P1 -->|"Gate F1 with R1"| S1["Security S1"]
  P2 -->|"Gate F2 with R2"| S2["Security S2"]
```

| Release | Content | Runs beside | Exit gate |
| --- | --- | --- | --- |
| **P0 Spikes** | SP1, SP6, SP7, SP8 (§9) | Workbench R0 | Spike reports written |
| **P1 Watch** | C1, then C4, then C2 | Workbench R1 | AI Tester and in-Chrome Deep scan use the broker; the recorder loads its hooks through C4; a recording keeps its exchanges and scripts; all with tests |
| **P2 Replay** | C3, C5 | Workbench R2 | A failed regression test can be re-run to its failing step; a Workbench request can send with an exported browser session |

**A piece is done only when a feature other than security uses it.** That keeps each piece general.

## 4. C1: debugger attach broker

```ts
// src/shared/cdp/broker.ts
interface DebuggerBroker {
  acquire(tabId: number, client: ClientId, opts?: { durable?: boolean }): Promise<CdpLease>;
}
interface CdpLease {
  transport: CdpTransport;                 // the existing interface in src/scan/cdp/transport.ts
  release(): Promise<void>;
  onLost(cb: (reason: 'tab_closed' | 'user_cancelled' | 'replaced' | 'worker_restart') => void): void;
}
type ClientId = 'ai_tester' | 'deep_scan' | 'capture' | 'security' | string;
```

- The first `acquire` for a tab attaches (protocol `1.3`); later ones share it. The last `release` detaches.
- Each client enables the CDP domains it needs; the broker counts enables per domain and disables a domain only when
  no client needs it.
- `chrome.debugger.onDetach` (tab closed, or the user pressed Cancel on Chrome's debugging bar) tells every lease.
- Leases marked `durable` are kept in `chrome.storage.session`. A restarted service worker re-attaches them and tells
  the client `worker_restart`, so capture can mark a gap.
- The existing `createChromeDebuggerTransport` stays; the broker hands one to each lease.

Tests: two clients on one tab; release order; domain counting; detach by the user; worker restart with a durable
lease; a failing attach (a `chrome://` page) is a clear error, not a crash.

## 5. C4: page hook library

```ts
// src/shared/pagehooks/  (page world, self-contained, never throws)
interface PageHookModule { id: string; install(ctx: HookContext): () => void }   // returns uninstall
interface HookContext { emit(type: string, payload: unknown): void; win: Window }
```

- One loader, injected at `document_start` in the page world by the existing main-world content script, and by CDP
  `Page.addScriptToEvaluateOnNewDocument` in browsers the companion drives.
- Modules: `network` (today's tracker), `dialogs` (today's page hooks), and later modules registered by other
  features, such as security's sink hooks. Each module is off until a feature switches it on, as the page hooks are
  today with `PAGE_HOOKS_SWITCH`.
- Events cross to the extension as a DOM `CustomEvent` with a name chosen per page load, so the page's own listeners
  cannot predict it.
- Pages on bot-guarded hosts get no hooks, as now ([flowProviders](../../src/shared/flowProviders.ts)).

Tests: the recorder's existing hook tests pass unchanged through the loader; a throwing module does not stop the
others; modules stay off until switched on; overhead measured (SP8).

## 6. C2: capture core

```ts
// src/shared/cdp/capture.ts
interface CaptureOptions {
  bodies: 'none' | 'json_and_documents' | 'all'; bodyCapBytes: number;      // default json_and_documents, 256 KB
  scripts: boolean; scriptCapBytes: number;                                // default false, 5 MB
  audits: boolean; frames: boolean;                                        // Target.setAutoAttach for frames and workers
  expiresInDays: number;                                                   // default 14
  stepRef: () => string | undefined;                                       // the recorder's current step
}
interface CaptureSession { id: string; stop(): Promise<CaptureSummary>; gaps(): CaptureGap[] }
startCapture(tabIds: number[], opts: CaptureOptions, broker: DebuggerBroker): Promise<CaptureSession>;
```

- Uses `Network` (with the `ExtraInfo` events for real cookies), `Audits`, `Debugger.scriptParsed` and
  `getScriptSource`, and `Target.setAutoAttach` with `flatten`.
- Writes as events arrive to Dexie tables `capturedExchanges` and `capturedScripts` (scripts by SHA-256, stored once),
  each with `expiresAt`; a cleanup on worker start removes expired rows.
- Records gaps (worker restart, detach) so a reader knows what it may have missed.
- Never uploads anything. Readers (Workbench R3, security, a failure report) take what they need and apply their own
  redaction.

Tests: an exchange per request on the scan fixture; caps and truncation flags; scripts stored once by hash; expiry
cleanup; a gap recorded on worker restart; recording behaviour unchanged with capture on (recorder e2e suite).

## 7. C3: step-level journey driver

```ts
// server/scan/journey/driver.ts
interface JourneyDriver {
  open(opts: { authProfile?: string; initScripts?: string[]; capture?: boolean }): Promise<BrowserSession>;
  runTo(session: BrowserSession, recording: RecordingSession, stepIndex: number, signal: AbortSignal): Promise<StepState>;
  snapshot(session: BrowserSession): Promise<PageState>;    // URL, cookies, storage, DOM snapshot
  page(session: BrowserSession): Page;                       // hand over the Playwright page
  close(session: BrowserSession): Promise<void>;
}
```

- Today's export turns steps into Playwright code strings ([exportService.ts](../../src/services/exportService.ts)).
  The driver needs the same translation as data. The step-to-action logic is split into a pure "action plan"
  (locator, action, value, waits) that both the code export and the driver use, so a replay and an exported test
  behave the same.
- Signs in with the companion's saved logins (`AuthStore`, `LoginOnceManager`), one storage state per profile.
- A healed step is reported in `StepState`, so a caller can refuse to trust it.
- Today's whole-spec replay stays for regression runs until the driver has matched it on the e2e suite.

Tests: the action plan gives the same code as today's export (snapshot of every step kind); `runTo` stops after the
right step on five fixture journeys; cancel mid-step; a failing step returns its error and a snapshot.

## 8. C5: session export

- From a signed-in tab, the extension reads cookies for the tab's site (`chrome.cookies.getAll`) and storage (CDP
  `DOMStorage` and `Storage`), and builds a Playwright storage state.
- It is sent to the companion over the existing native messaging channel and saved by `AuthStore` under a profile
  name (folder `0700`, file `0600`), never in the extension's storage or Supabase.
- The Workbench sees it as an auth profile of kind `browser_session` (Workbench WB-EXT-01), resolved by the companion
  runner.
- The person sees what will be exported (site, number of cookies, storage keys) and confirms.

Tests: the storage state loads in Playwright and the fixture shows the user signed in; nothing is written to
`chrome.storage` or sent to Supabase (canary); the profile name follows `PROFILE_RE`.

## 9. Spikes

| Spike | Question | Done when |
| --- | --- | --- |
| SP1 | Does CDP capture during recording change recorder behaviour, and what does it cost? | Recorder e2e suite green with capture on; overhead measured |
| SP6 | Does one broker work beside DevTools, the AI Tester and in-Chrome Deep scan on the same tab? | Prototype passes the three features' tests |
| SP7 | Can a recording run step by step in the companion from a shared action plan, with healed steps reported? | Prototype on five fixture journeys |
| SP8 | Hook loader cost and compatibility on React, Vue, Angular, Next.js and a Trusted Types page | Under 5% load-time cost, no app broken |

## 10. Ownership and paths

One workstream, **PF**, owns this plan. It follows the repository's [feature workflow](../agentic-workflow.md) and
the path rules of the [Workbench work plan](../Workbench/07-agent-work-plan.md).

| Owns | Reads |
| --- | --- |
| `src/shared/cdp/` (broker, capture), `src/shared/pagehooks/` (loader and the `network` and `dialogs` modules), `server/scan/journey/`, the action-plan split of `src/services/exportService.ts`, session export in the extension and companion | Recorder, Deep scan, AI Tester, companion suites, Workbench contracts |

Changes to the broker, capture, hooks or session export wait for a security review before merging, as they touch
tokens and page data.

## 11. Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Moving the AI Tester and Deep scan onto the broker breaks them | Medium | Medium | Their existing tests run unchanged; one feature moves at a time |
| Capture slows recording | Medium | Medium | Off by default; caps; SP1 measures it |
| Hooks break an application | Medium | Medium | Modules off until needed; never throw; SP8 |
| The action-plan split changes exported tests | Medium | High | Snapshot test of every step kind before and after |
| Captured data leaks | Low | High | Local only, expiry, no upload, canary tests, readers redact |
| Workbench and platform compete for the same people | Medium | Medium | P1 and P2 are small; each has a clear gate; security waits for both |
