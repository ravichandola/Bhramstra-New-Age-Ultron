# System architecture

Bhramastra is a Chrome extension with an optional companion program and an optional team backend.

```mermaid
flowchart LR
  Ext["Chrome extension"] <-->|"test runs, Deep scan"| Companion["Companion on the same computer"]
  Ext <-->|"shared work"| Backend["Supabase"]
  Console["Admin Console"] <--> Backend
  CI["CI job"] --> Backend
```

| Extension entrypoint | Job |
| --- | --- |
| `sidepanel/` | The React interface |
| `background.ts` | Tracks recording tabs, queues events, runs scans, talks to the companion |
| `content.ts` | Captures actions and evaluates checkpoints |
| `net.content.ts` | Sees the page's requests (page world, at document start) |
| `vitals.content.ts` | Collects Web Vitals (page world, at document start) |
| `agent.content.ts` | Lets the AI Tester read and act on the page |

The diagrams below cover recording on one computer. [Team backend](#team-backend) covers sign-in and sharing, and [Companion and installer](./companion.md) covers test runs.

## Runtime components

```mermaid
flowchart TB
  User["Tester"] --> Panel["React side panel"]
  User --> App["Web application"]
  Panel --> Store["Zustand session store"]
  Store --> Service["LiveSessionService"]
  Store -.-> Demo["MockSessionService in tests and outside Chrome"]
  Service <-->|"Capture commands"| Worker["MV3 background worker"]
  Worker <-->|"Recording state and page events"| Content["Content script"]
  Content --- App
  Worker <-->|"Binding and event queue"| Local["Chrome local storage"]
  Service <-->|"Drain event queue"| Local
  Service <-->|"Sessions, actions, checkpoints"| Dexie["Dexie and IndexedDB"]
  Demo <--> Dexie
  Panel --> Exports["Export service"]
  Exports --> Files["Downloads and preview"]
```

| Component | Responsibilities |
| --- | --- |
| [Panel entrypoint](../src/entrypoints/sidepanel/main.tsx) | Loads styles and bundled fonts, applies the cached theme, and mounts React. |
| [Panel app](../src/entrypoints/sidepanel/App.tsx) | Renders the header, recording views, and Scan. Hydrates theme and session state and updates the active timer while recording. |
| [Session store](../src/store/useSessionStore.ts) | Owns the UI snapshot, recording commands, selected environment and page, and the action subscription. Selects the live service when Chrome APIs are available. |
| [Live session service](../src/services/liveSessionService.ts) | Resolves the target tab, coordinates the worker, persists session events, and runs live checkpoints. |
| [Background worker](../src/entrypoints/background.ts) | Opens the side panel from the toolbar, tracks capture state and related tabs, handles route changes, and queues events for the panel. |
| [Content entrypoint](../src/entrypoints/content.ts) | Listens for supported interactions and evaluates checkpoint requests. Registers for matching HTTP(S) frames. |
| [Export service](../src/services/exportService.ts) | Converts the current session snapshot to Playwright, Markdown, JSON, or CSV. |

## Recording lifecycle

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Recording: Start recording
  Recording --> Paused: Pause
  Paused --> Recording: Resume
  Recording --> Stopped: Stop
  Paused --> Stopped: Stop
  Stopped --> Recording: Start a new recording
  Stopped --> Idle: Clear session
  Idle --> Stopped: Load demo session
```

A new recording replaces the previous session data. The live service resolves the active HTTP(S) tab in the current window first and can fall back to another supported tab in that window. The worker records the tab ID, related tabs, and allowed origin as the capture binding. The environment chosen in the panel remains a session label. [Live session service](../src/services/liveSessionService.ts) · [Worker](../src/entrypoints/background.ts)

Recordings store time segments. A start or resume opens a segment. Pause or stop closes it. The displayed timer sums the elapsed time for each segment and refreshes every 500 ms while recording. When the panel reopens, it loads the stored session and recomputes the timer from those timestamps. [Timer](../src/store/timer.ts) · [Panel app](../src/entrypoints/sidepanel/App.tsx)

## From browser action to timeline

```mermaid
sequenceDiagram
  actor Tester
  participant Panel as Side panel and live service
  participant Worker as Background worker
  participant Page as Content script
  participant Queue as Chrome local storage
  participant DB as Dexie

  Tester->>Panel: Start recording
  Panel->>DB: Save session with open segment
  Panel->>Worker: Start capture for tab and origin
  Worker->>Queue: Save capture binding
  Worker->>Page: Set recording ID
  Tester->>Page: Interact with the page
  Page->>Worker: Send formatted action
  Worker->>Queue: Append accepted event
  Queue-->>Panel: Notify storage change
  Panel->>DB: Drain and store action
  Panel-->>Tester: Show action in timeline
  Note over Panel,DB: Reopening the panel drains pending events and reloads the session.
```

## Runtime boundaries

The packaged extension starts at `src/entrypoints/background.ts`, `src/entrypoints/content.ts`, and `src/entrypoints/sidepanel/`. The main runtime uses the `BHRAMASTRA_*` message family and the `bhramastra_panel_db` database. It records actions and route changes with best-effort collection. Review [data and recording collector](./data-layer-and-collector.md) for coverage limits. [WXT configuration](../wxt.config.ts)

The earlier collector has its own message types, database, and debugger-related code. The older tests use this design as a reference. The current content entrypoint imports some shared locator, formatting, and URL helpers from those directories. TypeScript follows those imports even when the directories are outside the project’s root-file selection. [Earlier worker](../src/background/worker.ts) · [Earlier recorder](../src/content/recorder.ts) · [TypeScript config](../tsconfig.json)

The Scan tab shares the extension worker and content entrypoints with recording. Quick requests a top-frame snapshot from the active tab. Deep submits a job to the companion, which launches a fresh browser context; without a companion it runs inside Chrome. Scan runs use their own Dexie table and report format. [Exploratory Scan architecture](./exploratory-scan-implementation.md#choose-a-mode)

## Team backend

The backend is optional. Dexie stays the source of truth on each computer, and Supabase holds the shared copy of finished work.

```mermaid
flowchart LR
  Panel["Side panel"] --> Dexie["Dexie"]
  Panel --> Outbox["Outbox and sync engine"]
  Outbox <--> DB["Postgres with row-level security"]
  Outbox <--> Files["Private Storage bucket"]
  Console["Admin Console"] <--> DB
  Console --> Files
  Console --> Invites["send-invites"]
  CI["CI job with a token"] --> Suites["ci-suites"]
  Suites --> DB
  Purge["purge-storage"] --> Files
```

| Part | Responsibility |
| --- | --- |
| [Sync engine](../src/backend/sync.ts) | Queues changes, sends them in order with backoff, and pulls rows changed since the last visit. |
| [Share target](../src/backend/shareTarget.ts) | The signed-in person and open workspace. Without one, work stays local. |
| [Upload redaction](../src/backend/redactForUpload.ts) | Removes personal values before a test case leaves the computer. |
| [Migrations](../supabase/migrations) | Tables, row-level security and the functions that enforce review and membership rules. |
| [Edge Functions](../supabase/functions) | Invite emails, CI suite download and Storage clean-up. |
| [Admin Console](../web/src/app/App.tsx) | Web app for owners and admins. |

See the [Supabase backend](./supabase-backend.md) for the data model and rules.
