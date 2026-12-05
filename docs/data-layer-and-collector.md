# Data Layer, `SessionService` & Collector Engine

## Side Panel Data Model (Dexie / IndexedDB)

`BhramastraDatabase` ([db.ts](../src/storage/db.ts)) manages three IndexedDB object stores in `bhramastra_panel_db`:

```mermaid
erDiagram
  RECORDING_SESSION ||--o{ SESSION_SEGMENT : contains
  RECORDING_SESSION ||--o{ CAPTURE_GAP : records
  RECORDING_SESSION ||--o{ ACTION_ITEM : captures
  RECORDING_SESSION ||--o{ CHECKPOINT_ITEM : evaluates

  RECORDING_SESSION {
    string id PK
    string targetId
    string targetLabel
    string origin
    string entryRoute
    string status
    string collector
    number startedAt
    number stoppedAt
  }

  SESSION_SEGMENT {
    string id
    number startedAt
    number endedAt
  }

  ACTION_ITEM {
    string id PK
    string sessionId FK
    number step
    string kind
    string label
    number timestamp
    string selector
    number durationMs
    string result
    boolean verified
  }

  CHECKPOINT_ITEM {
    string id PK
    string sessionId FK
    string kind
    string selector
    string expectedValue
    string actualValue
    string status
    number createdAt
  }

  CAPTURE_GAP {
    string id
    string reason
    string route
    number timestamp
  }
```

## `SessionService` Contract

Defined in [sessionService.ts](../src/services/sessionService.ts) and implemented by `MockSessionService` ([mockSessionService.ts](../src/services/mockSessionService.ts)):

| Method | Responsibility |
|---|---|
| `getTargets()` | Returns available target environments (`Orders · Staging`, `Checkout · Acme App`, `Portal · Localhost`) |
| `getCurrentSession()` | Hydrates latest `RecordingSession`, sorted `ActionItem[]`, and `CheckpointItem[]` from Dexie |
| `startSession(target)` | Clears prior session store, starts a new `recording` session with an open `SessionSegment` |
| `pauseSession(sessionId)` | Closes the active segment (`endedAt = Date.now()`) and sets status to `paused` |
| `resumeSession(sessionId)` | Appends a new open `SessionSegment` and sets status back to `recording` |
| `stopSession(sessionId)` | Closes open segments, sets `stoppedAt`, and updates status to `stopped` |
| `resetSession()` | Clears sessions, actions, and checkpoints in Dexie |
| `loadDemoSession(target?)` | Populates a complete 14-action, 2-checkpoint, 1-gap sample session for demos |
| `pickElement(target?)` | Simulates picking a target DOM element for checkpoint authoring |
| `addCheckpoint(input)` | Evaluates and persists a `CheckpointItem` plus a corresponding `checkpoint` action |
| `subscribeActions(sessionId, cb)` | Streams mock actions and a sample capture gap (`iframe on /checkout not covered`) while recording |

## `chrome.storage.local` Persistence

[storageService.ts](../src/services/storageService.ts) wraps `chrome.storage.local` with a safe `localStorage` fallback (for Vitest/jsdom and standalone browser contexts):
- `bhramastra:theme`: `'dark' | 'light' | 'reading' | 'matrix'`
- `bhramastra:lastTargetId`: Last selected `TargetApp.id`

## Collector & Exporter Engine Modules (Backend Spike)

The repository also includes the live Chrome tab/DOM collector modules designed to plug into `SessionService`:

```mermaid
flowchart TD
  Page["Target Web App DOM"] --> Recorder["src/content/recorder.ts"]
  Recorder --> Locators["src/content/locators.ts (7-tier priority)"]
  Recorder --> Perf["PerformanceObserver (TTFB, FCP, LCP)"]
  Recorder -->|chrome.runtime.sendMessage| Worker["src/background/worker.ts"]
  Worker --> Debugger["chrome.debugger (Network Timing)"]
  Worker --> Sanitize["src/shared/sanitize.ts (URL & Secret Redaction)"]
  Worker --> JourneyDB["src/storage/journeyStore.ts (IDB)"]
  JourneyDB --> Exporters["src/exporters/ (json, markdown, playwright)"]
```

- **Locator Priority** (`src/content/locators.ts`): Resolves `testId` → `role` → `label` → `placeholder` → `text` → `scoped` (row context `[data-row-id]`) → `css` fallback (`locatorUtils.ts` filters unstable framework IDs like `:r`, `mui-`, `radix-`).
- **Privacy & Redaction** (`src/content/recorder.ts`, `src/shared/sanitize.ts`): Excludes `password`, `one-time-code`, `cc-*`, and OTP/token/card fields; masks non-sensitive inputs with `***` + `PARAM_N`; strips query strings and fragments from routes and diagnostic text.
- **Session Isolation** (`src/background/worker.ts`): Binds recording to a single `tabId` and `allowedOrigin`, auto-pauses with a `left_allowed_origin` gap on cross-origin navigation, requires explicit resume, and marks `interrupted` if the bound tab closes.
