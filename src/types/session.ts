export type ThemeMode = 'dark' | 'light' | 'reading' | 'matrix';

export type TabId = 'overview' | 'actions' | 'metrics' | 'export' | 'scan';

export type SessionStatus = 'idle' | 'recording' | 'paused' | 'stopped';

export type CollectorState = 'Idle' | 'Capturing' | 'Paused' | 'Stopped';

export interface TargetApp {
  id: string;
  label: string;
  origin: string;
  entryRoute: string;
}

export interface SessionSegment {
  id: string;
  startedAt: number;
  endedAt: number | null;
}

export interface CaptureGap {
  id: string;
  reason: string;
  route: string;
  timestamp: number;
}

export interface RecordingSession {
  id: string;
  targetId: string;
  targetLabel: string;
  origin: string;
  entryRoute: string;
  currentPageName?: string;
  pages?: string[];
  status: SessionStatus;
  collector: CollectorState;
  startedAt: number;
  stoppedAt: number | null;
  segments: SessionSegment[];
  gaps: CaptureGap[];
}

export type ActionKind = 'click' | 'input' | 'hover' | 'navigation' | 'checkpoint';

export interface ActionItem {
  id: string;
  sessionId: string;
  step: number;
  kind: ActionKind;
  elementType?: string;
  label: string;
  pageName?: string;
  frameLabel?: string;
  frameSelector?: string;
  timestamp: number;
  selector: string;
  inputValue?: string;
  durationMs: number;
  result: string;
  verified?: boolean;
}

export type CheckpointKind = 'visible' | 'text_equals' | 'url_matches';

export type CheckpointStatus = 'pass' | 'fail';

export interface CheckpointItem {
  id: string;
  sessionId: string;
  kind: CheckpointKind;
  pageName?: string;
  selector: string;
  expectedValue: string;
  actualValue: string;
  status: CheckpointStatus;
  createdAt: number;
}

export interface SessionSnapshot {
  session: RecordingSession | null;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
}

export interface PickedElement {
  selector: string;
  label: string;
  sampleText: string;
  currentUrl: string;
}

export interface NewCheckpointInput {
  sessionId: string;
  kind: CheckpointKind;
  pageName?: string;
  selector: string;
  expectedValue: string;
}

export interface MockStreamUpdate {
  action?: ActionItem;
  gap?: CaptureGap;
}
