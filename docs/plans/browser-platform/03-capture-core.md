# 03 Capture core (C2)

Size: L. Release: P1. Branch: `feature/platform-capture-core`. Needs plan 02 (broker) and spike SP1.
Security review required (it stores page data and tokens locally).

## What exists

- `src/collector/networkTracker.ts` counts requests in flight to know when a page is idle. Nothing keeps requests,
  responses or scripts.
- Dexie tables for recordings and the data layer (`docs/data-layer-and-collector.md`).

## Goal

Exchanges (requests and responses) and scripts of recorded tabs, stored **locally** with caps and expiry, linked to
recorded steps, readable by other features. First consumers: the failure report ("what did the page call before it
failed") and Workbench evidence (plan 16 in the Workbench plans). Security later.

## Non-goals

Uploading anything, redaction policy for readers (each reader redacts), HAR export (a possible later reader), on by
default.

## Design (platform document §6)

```ts
interface CaptureOptions {
  bodies: 'none' | 'json_and_documents' | 'all'; bodyCapBytes: number;   // default json_and_documents, 256 KB
  scripts: boolean; scriptCapBytes: number;                              // default false, 5 MB
  audits: boolean; frames: boolean;                                      // Target.setAutoAttach for frames and workers
  expiresInDays: number;                                                 // default 14
  stepRef: () => string | undefined;                                     // the recorder's current step
}
interface CaptureSession { id: string; stop(): Promise<CaptureSummary>; gaps(): CaptureGap[] }
startCapture(tabIds: number[], opts: CaptureOptions, broker: DebuggerBroker): Promise<CaptureSession>
```

Decisions:

1. Lives in `src/shared/cdp/capture.ts`; uses a **durable lease** on the broker with domains `Network` (with the
   `ExtraInfo` events so real cookies and raw headers are known), `Audits`, `Debugger` (`scriptParsed`,
   `getScriptSource`) and `Target.setAutoAttach { flatten: true }`.
2. **Dexie tables** `capturedExchanges` (id, captureId, tabId, frameId, stepRef, url, method, request headers/body
   up to cap, status, response headers/body up to cap, mime, timing, initiator, `truncated` flags, `expiresAt`) and
   `capturedScripts` (key SHA-256, text, url list, size, `expiresAt`; stored once). Index by `captureId`, `stepRef`,
   `expiresAt`. A schema version bump follows the repo's Dexie migration pattern with a test.
3. **Write as events arrive**, in small batches, so a service-worker stop loses little. Record **gaps** (worker
   restart, detach, cap reached, attach refused) with a reason and time so readers know what they may have missed.
4. **Expiry cleanup** on worker start and by alarm (`chrome.alarms` is probably already allowed; check before use):
   delete rows past `expiresAt`. A manual "Delete captured data" action per recording.
5. **Never uploads.** No network code in this module (enforce with an import-boundary test). Readers get a typed
   read API: `listExchanges({ captureId, stepRef })`, `getBody(id)`, `listScripts`.
6. Off unless a feature turns it on; the recorder gets a switch under its own settings only after SP1 shows the cost
   is acceptable. Show the person the Chrome "is being debugged" banner reason in plain words before it starts.
7. Sensitive data: cookies and `Authorization` are stored as captured (readers need them for diagnosis) but the
   storage is local, expires, and **never appears in logs, analytics, error reports, exports or Supabase sync**.
   Canary test: a captured secret string is found nowhere except the capture tables.

## Slices

1. Types, Dexie tables and the read API with fake data; tests for caps, truncation flags, gaps, hash dedupe, expiry.
2. Capture over a fake broker with recorded CDP event fixtures (JSON files); tests for request/response pairing,
   redirects, failed requests, `ExtraInfo` merge, iframes, workers.
3. Real run on the scan fixture site (`e2e/`): one exchange per request.
4. Recorder integration behind a switch; `stepRef` from the recorder; recorder e2e suite unchanged with capture on.
5. First reader: add "Requests during this step" to the failure details or the diagnostics view of a failed run; the
   reader redacts tokens by the repo's existing redaction helper.
6. Docs: `docs/data-layer-and-collector.md` section, privacy doc line (a person approves wording).

## Done when

A recording keeps its exchanges and scripts with capture on; the recorder e2e suite is green; one non-security reader
shows them; the canary and no-upload tests pass.
