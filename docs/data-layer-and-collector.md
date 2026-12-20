# Data and recording collector

A recording has a session record, a list of captured actions, and a list of checkpoints. The worker temporarily holds capture events in Chrome local storage, in chunks of 100 events under `bhramastra:pendingLiveEvents:<n>` with a small meta value under `bhramastra:pendingLiveEvents`, so an append does not rewrite the whole list. A write that fails is counted in session storage and shown as a `!` badge on the toolbar icon, and the next time the panel takes events it records the gap "N steps could not be saved". The extension has the `unlimitedStorage` permission, so the 10 MB quota does not apply. The live session service processes that queue and writes the session data to IndexedDB.

## Stored data

The active Dexie database is `bhramastra_panel_db`, schema version 11. The diagram shows the three recording tables. Time segments and capture gaps are arrays inside the session record.

```mermaid
erDiagram
  SESSION ||--o{ ACTION : contains
  SESSION ||--o{ CHECKPOINT : contains
  SESSION {
    string id PK
    string targetId
    string origin
    string entryRoute
    string status
    number startedAt
    number stoppedAt
    array segments
    array gaps
    array pages
  }
  ACTION {
    string id PK
    string sessionId FK
    number step
    string kind
    string selector
    string pageName
    string frameLabel
    string frameSelector
    number timestamp
  }
  CHECKPOINT {
    string id PK
    string sessionId FK
    string kind
    string selector
    string expectedValue
    string actualValue
    string status
  }
```

| Table | Purpose |
| --- | --- |
| `sessions` | Environment label, origin, entry route, lifecycle status, page labels, capture gaps, and active time segments. |
| `actions` | Ordered click, input, hover, navigation, and checkpoint steps. Each action can include a selector, page label, frame context, timestamp, duration, and result. |
| `checkpoints` | Expected and observed values, pass or fail status, selector, and the time of the check. |
| `vitalsEvents`, `sessionRuns` | Web Vitals per step, and the last 25 recordings. |
| `scanRuns` | Sanitized scan reports. |
| `testCases`, `suites`, `regressionRuns`, `manualSuites`, `manualRuns` | Test cases, suites and their runs. |
| `elements`, `blocks` | Shared elements and reusable blocks. |
| `outbox`, `syncCursors`, `sharedSettings` | Team sync: changes waiting to be sent, how far each table was pulled, and environments and page labels shared by a workspace. |

A start, demo load, or clear operation can replace or clear the current session data. The stopped session remains available to review and export until it is replaced or cleared. The older `qa_journey_recorder` IndexedDB database belonged to the earlier collector. Its code is gone, and a browser that used it may still hold that database. [Active schema](../src/storage/db.ts) · [Session types](../src/types/session.ts)

Recording data stays on the computer. With a team workspace open, finished work is also copied to Supabase; see the [Supabase backend](./supabase-backend.md).

## Preferences and capture state

| Chrome local storage key | Contents |
| --- | --- |
| `bhramastra:theme` | Selected theme. |
| `bhramastra:lastTargetId` | Last selected environment. |
| `bhramastra:customEnvironments` | User-defined environment labels and metadata. |
| `bhramastra:savedPages`, `bhramastra:currentPage` | Page labels and the active page selection. |
| `bhramastra:liveCapture` | Recording ID, bound tab, related tab IDs, origin, capture status, and latest route. |
| `bhramastra:pendingLiveEvents` | Action and gap events waiting for the live session service. |

The preference service mirrors settings into `localStorage` and uses that copy when Chrome storage is unavailable. Capture binding and events use Chrome local storage directly. [Storage service](../src/services/storageService.ts) · [Worker](../src/entrypoints/background.ts)

## Session service and messages

`SessionService` defines operations for starting and changing sessions, reading a snapshot, loading demo data, picking elements, adding checkpoints, and subscribing to actions. `LiveSessionService` adds browser capture and checkpoint evaluation. It inherits common session and demo operations from `MockSessionService`. The mock service can load a built-in sample session. Its regular recording subscription produces no sample actions. [Service contract](../src/services/sessionService.ts) · [Live implementation](../src/services/liveSessionService.ts) · [Mock implementation](../src/services/mockSessionService.ts)

| Direction | Messages | Purpose |
| --- | --- | --- |
| Side panel to worker | `BHRAMASTRA_START_CAPTURE`, `BHRAMASTRA_SET_CAPTURE_STATUS`, `BHRAMASTRA_REBIND_CAPTURE`, `BHRAMASTRA_CLEAR_CAPTURE` | Start, pause, resume, stop, or clear the capture binding. Rebind (sent by Resume) records the tab the person is on after the recorded tab closed; the worker reads that tab's URL itself and accepts only a page on the recorded site. |
| Worker to content script | `BHRAMASTRA_SET_RECORDING` | Apply or clear the recording ID in the target tab. |
| Content script to worker | `BHRAMASTRA_GET_CAPTURE_STATE` | Restore capture state after a page or frame loads. |
| Content script to worker | `BHRAMASTRA_CONTENT_ACTION`, `BHRAMASTRA_CONTENT_GAP` | Queue accepted actions and gaps for the panel. |
| Side panel to content script | `BHRAMASTRA_ENTER_PICKER`, `BHRAMASTRA_EVALUATE_CHECKPOINT` | Select an element or evaluate a checkpoint. Live checkpoint evaluation targets frame 0. |
| Content script to side panel | `BHRAMASTRA_ELEMENT_PICKED` | Return the element selector, name, and a short text sample. |

The worker checks the recording binding before accepting actions and uses the tab URL for its origin check when available. A storage change wakes the panel’s action subscription. The live service drains the queue, matches events to a session, skips action IDs already present, assigns step numbers, and updates the panel. It also drains pending events when loading the current session. Queue reads, clears, and Dexie writes are separate operations, so capture is best effort. [Worker](../src/entrypoints/background.ts) · [Live session service](../src/services/liveSessionService.ts)

## Capture scope and evidence

- **Tab and route tracking.** The worker tracks the initial tab and can enroll related tabs opened during recording. It watches main-frame navigations and SPA history updates, records same-origin route changes, and queues a gap when a tracked tab leaves the allowed origin. Closing a tracked tab can move capture to another tab that belongs to the session. Closing the last one pauses the binding with `pausedReason: 'tab-closed'` (the panel then pauses the session and says why). A browser restart sends no tab events, so on every worker start (strictly on `onStartup`, where old tab ids may be reused) and when the panel hydrates, a live binding with none of its tabs (`chrome.tabs.get`) is paused with `pausedReason: 'browser-restarted'` ([`pauseIfTabsGone`](../src/shared/sessionTabs.ts)); the session's open time segment then ends at its last step, so the timer skips the closed time. Resume binds a new tab, records a navigation step if it is on another page, and stamps its steps with the id of the tab it replaces (`replacedTabs`, `canonicalTabId`) so the exported test stays on one page. The active session model has recording, paused, and stopped states. [Worker](../src/entrypoints/background.ts) · [Session types](../src/types/session.ts)
- **Inputs and clicks.** The content script captures supported clicks, hover triggers, keyboard actions, field changes, and select changes. It groups normal text input until a flush event such as blur or the next interaction. File selection is recorded as a capture gap. [Content entrypoint](../src/entrypoints/content.ts)
- **Selectors and frames.** The recorder prefers useful locators such as test IDs and role/name pairs, with CSS fallbacks. It can add an iframe label and selector when the action comes from a subframe. The generated Playwright steps use the recorded frame selector when present. Frame identification can use a fallback selector and may need review, especially with repeated or nested frames. [Locator engine](../src/locators/engine.ts) · [Content entrypoint](../src/entrypoints/content.ts) · [Export service](../src/services/exportService.ts)
- **Checkpoint evaluation.** Visibility uses the element’s bounding box. Text and URL checks can pass on a substring match. A live checkpoint produces a checkpoint record and a corresponding action. The picker or evaluation can fall back to the mock service when a live request is unavailable, so confirm the target tab when a result is unexpected. [Content entrypoint](../src/entrypoints/content.ts) · [Live session service](../src/services/liveSessionService.ts)

## Privacy and exports

The live formatter substitutes a parameter reference for inputs it classifies as sensitive, including password, OTP, and card-related fields. Other typed values are stored locally up to 100,000 characters for replay; labels show a short preview. Team uploads apply redaction and shorten non-variable typed values to a preview. AI action descriptions remove the typed value and its preview. These checks are heuristic, and other text can still be sensitive. The route formatter removes fragments and tracking parameters, masks known sensitive query keys, and keeps other query values. Diagnostic sanitization strips queries and fragments from embedded URLs. Checkpoint values and observed text can also appear in exports, so review generated files before sharing them. See [Recorder capture and replay](./recorder-capture-and-replay.md). [Step formatter](../src/content/stepFormatter.ts) · [URL helpers](../src/shared/sanitize.ts) · [Export service](../src/services/exportService.ts)
