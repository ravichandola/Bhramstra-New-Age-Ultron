export const SCHEMA_VERSION = 1;

export type RecordingState =
  | 'idle'
  | 'recording'
  | 'paused'
  | 'stopped'
  | 'interrupted';

export type CollectorAvailability = 'active' | 'suspended' | 'unavailable';

export interface CollectorStatus {
  lifecycle: CollectorAvailability;
  reason?: string;
}

export interface ActiveSegment {
  segmentId: string;
  startedAt: number;
  endedAt: number | null;
}

export interface CoverageGap {
  gapId: string;
  timestamp: number;
  reason:
    | 'left_allowed_origin'
    | 'tab_closed'
    | 'browser_closed'
    | 'collector_failure'
    | 'unsupported_navigation'
    | 'unsupported_action'
    | 'navigation_interrupted_capture';
  details: string;
}

export interface Recording {
  schemaVersion: number;
  recordingId: string;
  tabId: number;
  tabTitle: string;
  allowedOrigin: string;
  entryRoute: string;
  state: RecordingState;
  startedAt: number;
  stoppedAt: number | null;
  segments: ActiveSegment[];
  collectorStatus: CollectorStatus;
  gaps: CoverageGap[];
  requiresExplicitResume: boolean;
}

export type LifecycleEventType =
  | 'SESSION_STARTED'
  | 'SESSION_PAUSED'
  | 'SESSION_RESUMED'
  | 'SESSION_STOPPED'
  | 'SESSION_INTERRUPTED'
  | 'SAME_ORIGIN_NAVIGATION'
  | 'ORIGIN_LEFT'
  | 'ORIGIN_RETURNED';

export interface RecordedEvent {
  eventId: string;
  recordingId: string;
  sequence: number;
  timestamp: number;
  type: LifecycleEventType;
  route?: string;
  details?: string;
}

export type ActionKind =
  | 'click'
  | 'fill'
  | 'check'
  | 'select'
  | 'press'
  | 'hover'
  | 'navigation';

export type LocatorStrategy =
  | 'testId'
  | 'role'
  | 'label'
  | 'placeholder'
  | 'text'
  | 'scoped'
  | 'css';

export interface LocatorCandidate {
  strategy: LocatorStrategy;
  value: string;
  unique: boolean;
  rowContext?: string;
}

export interface ActionTarget {
  candidates: LocatorCandidate[];
  ambiguous: boolean;
  needsReview: boolean;
}

export interface ActionRecord {
  actionId: string;
  recordingId: string;
  documentId: string;
  sequence: number;
  timestamp: number;
  kind: ActionKind;
  target: ActionTarget | null;
  valueRedacted?: string;
  parameterRef?: string;
  checked?: boolean;
  key?: string;
  navigationOutcome?: string;
}

export interface ContentActionPayload {
  actionId: string;
  recordingId: string;
  documentId: string;
  timestamp: number;
  kind: ActionKind;
  target: ActionTarget | null;
  valueRedacted?: string;
  parameterRef?: string;
  checked?: boolean;
  key?: string;
}

export type CheckpointKind =
  | 'visible'
  | 'text_matches'
  | 'url_matches'
  | 'enabled';

export type CheckpointApprovalState = 'draft' | 'approved' | 'rejected';

export type CheckpointEvaluationResult = 'Passed' | 'Failed' | 'Not evaluated';

export interface CheckpointRecord {
  checkpointId: string;
  recordingId: string;
  stepId: string;
  kind: CheckpointKind;
  target: ActionTarget | null;
  expectedValue: string;
  approvalState: CheckpointApprovalState;
  observedResult: string;
  evaluationResult: CheckpointEvaluationResult;
  evaluatedAt: number;
  addedInReview: boolean;
}

export type MetricScope = 'document' | 'action' | 'network';
export type MetricAvailability = 'final' | 'provisional' | 'partial' | 'unavailable';
export type CorrelationConfidence = 'high' | 'medium' | 'ambiguous';

export interface MetricRecord {
  metricId: string;
  recordingId: string;
  scope: MetricScope;
  documentId: string;
  actionId?: string;
  name: string;
  valueMs: number | null;
  source: string;
  status: MetricAvailability;
  reason?: string;
  confidence?: CorrelationConfidence;
}

export interface NetworkEvidence {
  requestId: string;
  recordingId: string;
  method: string;
  sanitizedPath: string;
  status: number | null;
  startTime: number;
  endTime: number | null;
  durationMs: number | null;
  correlatedActionId?: string;
  confidence: CorrelationConfidence;
}

export interface ReviewedStep {
  stepId: string;
  actionIds: string[];
  description: string;
  excluded: boolean;
  locatorOverride?: string;
  observedOutcomes: string[];
  checkpointIds: string[];
  metricRefs: string[];
}

export interface TestCaseRevision {
  revisionId: string;
  recordingId: string;
  title: string;
  objective: string;
  preconditions: string;
  parameters: Record<string, string>;
  steps: ReviewedStep[];
  unresolvedItems: string[];
}

export type PanelToWorkerMessage =
  | { type: 'GET_STATE' }
  | { type: 'START_RECORDING'; eventId?: string }
  | { type: 'PAUSE_RECORDING'; eventId?: string }
  | { type: 'RESUME_RECORDING'; eventId?: string }
  | { type: 'STOP_RECORDING'; eventId?: string; simulateCollectorFailure?: boolean }
  | { type: 'DELETE_RECORDING'; recordingId: string }
  | { type: 'CONTENT_ACTION'; payload: ContentActionPayload }
  | { type: 'CONTENT_GAP'; recordingId: string; reason: CoverageGap['reason']; details: string }
  | { type: 'START_ELEMENT_PICKER' }
  | { type: 'ELEMENT_PICKED'; target: ActionTarget }
  | {
      type: 'ADD_CHECKPOINT';
      stepId: string;
      kind: CheckpointKind;
      target: ActionTarget | null;
      expectedValue: string;
    }
  | { type: 'APPROVE_CHECKPOINT'; checkpointId: string }
  | { type: 'EDIT_CHECKPOINT_EXPECTED'; checkpointId: string; expectedValue: string }
  | { type: 'CONTENT_METRIC'; metric: Omit<MetricRecord, 'metricId'> & { metricId?: string } }
  | { type: 'ENABLE_NETWORK_DEBUGGER' }
  | { type: 'SAVE_REVISION'; revision: TestCaseRevision };

export interface WorkerStateResponse {
  ok: boolean;
  error?: string;
  recording: Recording | null;
  actions: ActionRecord[];
  checkpoints?: CheckpointRecord[];
  metrics?: MetricRecord[];
  network?: NetworkEvidence[];
  revision?: TestCaseRevision | null;
  activeDurationMs: number;
}
