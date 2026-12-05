# System Architecture & Data Flow

Bhramastra separates the **Side Panel Frontend** from the **Session Data Provider** using the `SessionService` TypeScript interface ([sessionService.ts](../src/services/sessionService.ts)). This lets the investor-demo frontend run standalone with `MockSessionService` while preserving a clean integration seam for the live MV3 background worker and DOM collector.

## High-Level Component Architecture

```mermaid
flowchart TD
  subgraph Extension["Chrome Extension (MV3)"]
    BG["background.ts (Side Panel Trigger)"]
    subgraph Panel["Side Panel (sidepanel.html)"]
      Main["main.tsx (Fonts + Theme Init)"]
      App["App.tsx (Shell + 500ms Timer)"]
      Header["PanelHeader + Theme + Menu"]
      Tabs["TabBar (4 Views)"]
      Views["Feature Tabs"]
    end
  end

  subgraph State["State & Services"]
    ThemeStore["useThemeStore"]
    SessionStore["useSessionStore"]
    Svc["SessionService"]
    Mock["MockSessionService"]
    ExportSvc["exportService.ts"]
  end

  subgraph Storage["Browser APIs & Storage"]
    ChromeLocal["chrome.storage.local"]
    IDB["Dexie IndexedDB"]
    Downloads["chrome.downloads / Blob"]
  end

  BG -->|opens| Main
  Main --> App
  App --> Header
  App --> Tabs
  App --> Views
  Header --> ThemeStore
  Views --> SessionStore
  ThemeStore --> ChromeLocal
  SessionStore --> Svc
  SessionStore --> ChromeLocal
  Svc --> Mock
  Mock --> IDB
  Views --> ExportSvc
  ExportSvc --> Downloads
```

## Session Lifecycle & Panel Reopen Sequence

Active duration is never kept as an incrementing counter in memory; instead, it is derived from stored `segments` (`{ startedAt, endedAt }`) via `computeActiveDurationMs` ([timer.ts](../src/store/timer.ts)). Closing and reopening the side panel immediately recovers both the exact session state and elapsed time.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant UI as OverviewTab
  participant Store as useSessionStore
  participant Local as chrome.storage.local
  participant Svc as MockSessionService
  participant DB as Dexie IndexedDB

  User->>UI: Select target (Orders Staging)
  UI->>Store: selectTarget(id)
  Store->>Local: Save lastTargetId

  User->>UI: Click Start recording
  UI->>Store: startRecording()
  Store->>Svc: startSession(target)
  Svc->>DB: Save session (endedAt = null)
  Svc-->>Store: Return SessionSnapshot (recording)
  Store->>Svc: subscribeActions(sessionId)

  loop Every 2.6s while recording
    Svc->>DB: Persist ActionItem / CaptureGap
    Svc-->>Store: Emit MockStreamUpdate
  end

  User->>UI: Click Pause
  Store->>Svc: pauseSession(sessionId)
  Svc->>DB: Close segment (endedAt = now)

  Note over UI,DB: Side panel closed and reopened
  UI->>Store: hydrate()
  Store->>Local: Load lastTargetId
  Store->>Svc: getCurrentSession()
  Svc->>DB: Read latest session, actions, checkpoints
  Store->>Store: computeActiveDurationMs(session, now)
```

## Active vs. Collector Modules in This Repo

The workspace contains two complementary parts:

1. **Active Side Panel Frontend (`src/entrypoints/`, `src/features/`, `src/services/`, `src/store/`, `src/styles/`, `src/types/`)**:
   - Built by WXT (`wxt.config.ts`) into `.output/chrome-mv3/` and mirrored to `dist/`.
   - Strict TypeScript checked against `.wxt/tsconfig.json` (`verbatimModuleSyntax: true`, `strict: true`, `noUncheckedIndexedAccess: true`).
2. **Collector & Automation Modules (`src/background/worker.ts`, `src/content/`, `src/exporters/`, `src/shared/`, `src/storage/journeyStore.ts`, `tests/`)**:
   - Earlier MV3 backend spike implementing `chrome.scripting` injection, `chrome.debugger` network timing, DOM locator resolution, sensitive field exclusion, and `QA-101`–`QA-108` Playwright tests.
   - Excluded from the side panel frontend `tsconfig.json` build while kept intact in the repository as the reference collector backend.
