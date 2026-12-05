# Side Panel UI & Component Architecture

The side panel is designed for a `360px–420px` full-height Chrome Side Panel viewport with zero horizontal overflow, 44px minimum touch targets, semantic HTML landmarks, and every React component kept under 150 lines.

## Component Hierarchy

```mermaid
flowchart LR
  App["App.tsx"] --> PanelHeader["PanelHeader.tsx"]
  App --> TabBar["TabBar.tsx"]
  App --> Main["Tab Panel Container"]

  PanelHeader --> BrandLogo["BrandLogo.tsx"]
  PanelHeader --> StatusPill["Status Pill"]
  PanelHeader --> ThemeToggle["ThemeToggleButton.tsx"]
  PanelHeader --> HeaderMenu["HeaderMenu.tsx"]

  Main --> Overview["OverviewTab.tsx"]
  Main --> Actions["ActionsTab.tsx"]
  Main --> Metrics["MetricsTab.tsx"]
  Main --> Export["ExportTab.tsx"]

  Overview --> TargetSelector["TargetSelector.tsx"]
  Overview --> DetailsCard["SessionDetailsCard.tsx"]
  Overview --> Timeline["ActionTimeline.tsx"]
  Overview --> Checkpoints["CheckpointSection.tsx"]
  Checkpoints --> CPComposer["CheckpointComposer.tsx"]
  Checkpoints --> CPList["CheckpointList.tsx"]
  Overview --> Gaps["CaptureGapsSection.tsx"]

  Actions --> ActionRow["ActionRow.tsx"]
  Actions --> VirtualList["VirtualizedActionList.tsx"]

  Metrics --> StatTile["StatTile.tsx"]
  Metrics --> ActivityChart["ActivityChart.tsx"]
  Metrics --> BreakdownTable["BreakdownTable.tsx"]

  Export --> ExportSummary["ExportSummary.tsx"]
  Export --> ExportPreview["ExportPreview.tsx"]
```

## Recording State Machine

```mermaid
stateDiagram-v2
  [*] --> idle : Initial mount or Clear session
  idle --> recording : Select target and click Start recording
  recording --> paused : Click Pause (closes active segment)
  paused --> recording : Click Resume (opens new segment)
  recording --> stopped : Click Stop (closes active segment)
  paused --> stopped : Click Stop
  stopped --> recording : Select target and click Start recording
  stopped --> idle : Header menu Clear session
```

## Tab Specifications

### 1. Header & Tab Bar
- **Header** (`src/features/header/PanelHeader.tsx`): Renders `<BrandLogo />` (`28x28` SVG adapting to the active theme), `"Bhramastra"` title, live `role="status"` pill (`Idle`, `Paused`, or `Recording` with animated pulse dot when reduced motion is not active), `<ThemeToggleButton />`, and `<HeaderMenu />` (`Load demo session`, `Copy session ID`, `Clear session`).
- **TabBar** (`src/features/header/TabBar.tsx`): Implements `role="tablist"` with roving `tabIndex`, `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation, and an underline indicator rendered via CSS `[role='tab'][aria-selected='true']::after`.

### 2. Overview Tab (`src/features/overview/`)
- **Idle / Stopped view**:
  - `"Session overview"` heading + subtitle `"Target, recording controls, and session details."`
  - **Target selector** (`TargetSelector.tsx`): Radix `Select` bound to `<label>` with targets `"Orders · Staging"`, `"Checkout · Acme App"`, and `"Portal · Localhost"`.
  - **Start recording** button: Full-width `--accent` button, `disabled` until a target is selected.
  - **Session details** (`SessionDetailsCard.tsx`): Semantic `<table>` displaying `Origin`, `Entry route`, monospace `Active duration` (`00:00`), and `Collector` (`Idle` / `Stopped`).
  - **Checkpoints** and **Capture gaps** collapsibles with count badges.
- **Recording / Paused view**:
  - Live `mm:ss` monospace timer (`data-testid="live-timer"`).
  - 2-column action controls: **Pause** / **Resume** + **Stop** (danger style).
  - **Actions (N)** vertical timeline (`ActionTimeline.tsx`) with latest/verified highlights, expandable detail rows, and empty-state prompt before the first action arrives.
  - **+ Add checkpoint** toggle (`CheckpointSection.tsx` + `CheckpointComposer.tsx`) supporting `Visible`, `Text equals`, and `URL matches`, mock **Pick element**, expected value input, and Pass/Fail badges.
  - **Capture gaps** collapsible (`CaptureGapsSection.tsx`) displaying warning icons (`AlertTriangle`) for gaps or a green tick (`CheckCircle2`) with `"No coverage gaps recorded"`.

### 3. Actions Tab (`src/features/actions/`)
- Type filter dropdown (`All types`, `Clicks`, `Inputs`, `Navigations`, `Checkpoints`) and `Oldest first` / `Newest first` sort toggle.
- Expandable rows (`ActionRow.tsx`) showing step number, `lucide-react` type icon, label, `HH:MM:SS` timestamp, and collapsible `<dl>` with `Selector`, `Duration`, and `Result`.
- Automatically switches to `VirtualizedActionList.tsx` (`@tanstack/react-virtual`) when `visibleActions.length > 200`.

### 4. Metrics Tab (`src/features/metrics/`)
- Empty state (`No session metrics yet`) before any session is recorded.
- 2x2 grid of `StatTile` cards: **Coverage %**, **Pass rate**, **Actions / min**, and **Duration**.
- **Activity over time** (`ActivityChart.tsx`): Pure SVG 8-interval bar chart themed with `--accent` and wrapped in `<figure>` / `<figcaption>` with descriptive `aria-label`.
- **Breakdown** (`BreakdownTable.tsx`): Semantic `<table>` counting `Clicks`, `Inputs`, `Navigations`, and `Checkpoints`.

### 5. Export Tab (`src/features/export/`)
- Disabled notice when no session actions or checkpoints exist.
- **Export summary** (`ExportSummary.tsx`): Target, origin, duration, and action/checkpoint/gap counts.
- **Export buttons**:
  - **Export Playwright (.spec.ts)**: Generates runnable `@playwright/test` code via `buildPlaywrightSpec`.
  - **Export JSON**: Exports structured `schemaVersion: 1` JSON via `buildSessionJson`.
  - **Export CSV**: Exports RFC-4180 escaped CSV rows via `buildSessionCsv`.
- **ExportPreview** (`ExportPreview.tsx`): Displays the generated file content with a one-click **Copy** button and live status confirmation.
