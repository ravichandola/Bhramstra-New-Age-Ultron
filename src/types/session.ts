import type { LocatorPlan, LocatorStep } from '../locators/types';
import type { PointerGesture } from '../gestures/types';
import type { PdfSpec } from '../pdf/types';
import type { ColumnRef, TableSource, TableSpec } from '../tables/types';
import type {
  StepVitalsRecord,
  VitalsCollectorConfig,
  VitalsEvent,
} from '../features/metrics/webVitalsTypes';

export type ThemeMode = 'dark' | 'light' | 'reading' | 'matrix';

export type TabId = 'overview' | 'review' | 'repository' | 'metrics' | 'export' | 'scan';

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
  /** Set when the gap is an off-app page or embedded frame; drives the always-visible warning. */
  externalOrigin?: string;
  /** The external origin is an iframe inside the app (recorded) rather than a page we left (not recorded). */
  embedded?: boolean;
  /** The recording follows this other site: its steps are recorded and replay there. Not a warning. */
  followed?: boolean;
  /** The user stopped recording on this site; its steps are no longer captured. */
  stoppedOrigin?: string;
}

export interface RecordingSession {
  id: string;
  targetId: string;
  targetLabel: string;
  origin: string;
  /** Full origin incl. protocol (e.g. http://127.0.0.1:8099). Absent on sessions recorded before this field existed. */
  baseUrl?: string;
  entryRoute: string;
  currentPageName?: string;
  pages?: string[];
  /** Set when this recording carries on from another that got too long (Split here). */
  continuesFrom?: { sessionId: string; title: string };
  status: SessionStatus;
  collector: CollectorState;
  startedAt: number;
  stoppedAt: number | null;
  segments: SessionSegment[];
  gaps: CaptureGap[];
  stepVitals?: StepVitalsRecord[];
  vitalsEvents?: VitalsEvent[];
  vitalsConfig?: VitalsCollectorConfig;
  /** Set by the export layer from the AI summary; absent in stored sessions. */
  aiSummary?: SessionAiSummary;
  /** Variables for typed values moved out of the steps (set by the export layer). */
  testData?: TestVariable[];
  /** Window size, language and time zone of the browser that recorded; the replay uses the same. */
  browserContext?: RecordedBrowserContext;
}

export interface RecordedBrowserContext {
  viewport?: { width: number; height: number };
  /** BCP 47 language tag, e.g. en-IN. Drives number, date and currency formats. */
  locale?: string;
  /** IANA time zone, e.g. Asia/Kolkata. */
  timezoneId?: string;
}

export interface StoredVitalsEvent {
  id: string;
  sessionId: string;
  timestamp: number;
  event: VitalsEvent;
}

export interface RecordingRunSnapshot {
  id: string;
  targetId: string;
  targetLabel: string;
  origin: string;
  entryRoute: string;
  startedAt: number;
  stoppedAt: number | null;
  session: RecordingSession;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  stepVitals: StepVitalsRecord[];
}

export type ActionKind = 'click' | 'input' | 'hover' | 'navigation' | 'checkpoint';

/** Something visible on the page that a test can assert on. Text only; never field values. */
export interface OutcomeSignal {
  role: 'dialog' | 'alert' | 'heading' | 'rows';
  text: string;
  selector?: string;
  /** rows only: how many items the table or list holds. `selector` then matches the items. */
  count?: number;
  /** The selector is position-based (nth-of-type) because the element has no test id, stable id or label. */
  fragile?: boolean;
}

/** A table or list that grew or shrank. `selector` matches its rows/items. */
export interface CountChange {
  text: string;
  selector: string;
  from: number;
  to: number;
  fragile?: boolean;
}

/** What changed on the page shortly after an action, measured live while recording. */
export interface ActionOutcome {
  urlChangedTo?: string;
  titleChangedTo?: string;
  appeared: OutcomeSignal[];
  disappeared: OutcomeSignal[];
  countChanged?: CountChange[];
}

/**
 * What the replay must wait for after an action, instead of a fixed sleep. Measured at record time:
 * the same-origin API calls the action started, and the loaders or spinners that showed and went away.
 */
export interface ActionWaits {
  /** Same-origin fetch/XHR the action started. Path only: never a query string, header or body. */
  responses?: { method: string; path: string }[];
  /** Selectors of loaders that were visible and then removed. The replay waits for them to be hidden. */
  loadersHidden?: string[];
}

/** The page an action ran on and the page it left the browser on, kept when it is copied to another test case. */
export interface RecordedPage {
  before: string;
  after: string;
}

export interface ActionItem {
  /** Set on an action copied from another test case (see testcase/transfer.ts). */
  recordedPage?: RecordedPage;
  id: string;
  sessionId: string;
  step: number;
  kind: ActionKind;
  elementType?: string;
  label: string;
  /** Optional plain-English rewrite of `label` (on-device AI). Display/export only; `label` still drives replay logic. */
  aiLabel?: string;
  /** Name of the TEST_DATA variable this input is filled from (set by the export layer). */
  dataRef?: string;
  /** A data row replaced this variable for this input, so checks that name it use the row's value (set by applyRow). */
  replacesRef?: string;
  pageName?: string;
  frameLabel?: string;
  frameSelector?: string;
  timestamp: number;
  selector: string;
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
  inputValue?: string;
  /**
   * Typed exactly as given: a data row's value. The exporter never turns it into a relative date, a unique
   * sign-up value or a value read from the page, so the row's value is the one the app gets.
   */
  exactValue?: boolean;
  durationMs: number;
  result: string;
  verified?: boolean;
  /** Origin of an off-app link this step follows (e.g. https://docs.example.com). */
  externalOrigin?: string;
  /** The external origin is loaded in an iframe inside the app rather than navigated to. */
  externalEmbedded?: boolean;
  /** Page change seen right after this action; arrives a moment after the step itself. */
  outcome?: ActionOutcome;
  /** Waits the replay should use instead of fixed sleeps. */
  waits?: ActionWaits;
  /** Origin of the page this step was recorded on when it is not the app: a sign-in or payment provider, or another site. */
  pageOrigin?: string;
  /** What that page is for. `site` is an ordinary other site the recording followed; a missing value on an old recording means a provider. */
  pageFlow?: 'sign-in' | 'payment' | 'site';
  /** Seconds this step may take (set by the export layer from the reviewed test case). */
  timeoutSec?: number;
  /** Set when a test is planned: wait this long before the step, whatever the page shows. */
  pauseSec?: number;
  /** Replay only when its element shows up (set by the export layer from the reviewed test case). */
  optional?: boolean;
  /** An If condition: the spec stores whether it holds in this variable instead of failing (set by the export layer). */
  decides?: string;
  /** Replay only when every one of these conditions came out this way (set by the export layer). */
  branch?: Array<{ flag: string; is: boolean }>;
  /** Drag-and-drop: where the dragged element (`selector`/`locator`) was dropped. */
  dropTarget?: DropTarget;
  /** Where in the element the pointer was (0–1), for canvases and closed components where the point matters. */
  position?: { x: number; y: number };
  /** A drag, stroke, press or zoom on a canvas or chart; `position` is where it ended. */
  gesture?: PointerGesture;
  /** Set when the recorder took a click on a plain element for a step: how sure it is, and why. Absent: fully confident. */
  inferred?: InferredClick;
  /** The element appears only after scrolling this list; the replay scrolls until it exists. */
  scrollReveal?: ScrollReveal;
  /** Native dialogs (alert, confirm, prompt) this step opened, with the answer given while recording. */
  dialogs?: RecordedDialog[];
  /** Browser permissions the page asked for after this step (geolocation, notifications, camera...). */
  permissions?: BrowserPermission[];
  /** Shared element this step acts on (src/elements). The replay uses the element's current locator. */
  elementId?: string;
}

/** Why the recorder thinks a click on a plain element was meant (see src/content/plainClick.ts). */
export type ClickSignal = 'pointer' | 'hint' | 'row' | 'focusable' | 'icon' | 'handled';

export interface InferredClick {
  confidence: 'likely' | 'unsure';
  signals: ClickSignal[];
}

export interface ScrollReveal {
  /** The list that was scrolled; absent for the page itself. */
  container?: string;
  direction: 'down' | 'up';
}

export interface DropTarget {
  selector: string;
  locator?: LocatorPlan;
  /** Readable name of the drop zone. */
  label: string;
  /**
   * html5: the page uses native drag events (draggable=true). mouse: a library that follows the pointer
   * (dnd-kit, react-beautiful-dnd, SortableJS fallback, kanban boards); replayed with real mouse moves.
   */
  mode?: 'html5' | 'mouse';
  /** Where in the drop zone the pointer was released, as a fraction of its width and height (0..1). */
  position?: { x: number; y: number };
}

export type BrowserPermission = 'geolocation' | 'notifications' | 'camera' | 'microphone' | 'clipboard-read';

/** A native dialog is not part of the page, so the replay must know in advance how to answer it. */
export interface RecordedDialog {
  type: 'alert' | 'confirm' | 'prompt';
  /** Dialog text, sanitized. Shown in the spec and the report; never drives the answer. */
  message: string;
  /** OK (true) or Cancel (false). An alert is always accepted. */
  accepted: boolean;
  /** What was typed into a prompt. Absent when cancelled, or when the text looked secret. */
  promptText?: string;
  /** The typed prompt text looked like a secret and was not stored; the replay reads it from the environment. */
  promptSecret?: boolean;
}

/** Something the page did after a step that the step's own record must carry (sent from the MAIN-world hooks). */
export type ActionPageEvent =
  | { kind: 'dialog'; dialog: RecordedDialog }
  | { kind: 'permission'; permission: BrowserPermission };

export type CheckpointKind =
  | 'visible'
  | 'hidden'
  | 'enabled'
  | 'text_equals'
  | 'text_contains'
  | 'url_matches'
  | 'count'
  /** A check on a table or grid; its details are in `table` (src/tables). */
  | 'table'
  /** A check on a PDF the flow downloaded or opened; its details are in `pdf` (src/pdf). */
  | 'pdf';

export type CheckpointStatus = 'pass' | 'fail';

export interface CheckpointItem {
  id: string;
  sessionId: string;
  kind: CheckpointKind;
  pageName?: string;
  selector: string;
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
  /** Iframe the element lives in, so the replayed assertion looks inside it. */
  frameSelector?: string;
  expectedValue: string;
  actualValue: string;
  status: CheckpointStatus;
  createdAt: number;
  /**
   * Hidden checkpoints only. Default (undefined/true): the element must exist and be hidden, so a
   * wrong or outdated locator fails instead of staying green. false: a removed element also counts.
   */
  requireExists?: boolean;
  /** Shared element this check looks at (src/elements). The replay uses the element's current locator. */
  elementId?: string;
  /** Kind `table` only: what to check in the table at `selector`. */
  table?: TableSpec;
  /** Kind `pdf` only: what to check in the PDF. */
  pdf?: PdfSpec;
}

export interface SessionSnapshot {
  session: RecordingSession | null;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  stepVitals?: StepVitalsRecord[];
}

export interface PickedElement {
  selector: string;
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
  label: string;
  sampleText: string;
  currentUrl: string;
}

/**
 * A table the tester clicked, as the content script read it. Sent to the side panel in memory; `samples` holds
 * cell values and is never stored.
 */
export interface PickedTable {
  selector: string;
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
  source: TableSource;
  /** Structural and manual tables: selectors relative to the table root. */
  layout?: TableSpec['layout'];
  columns: ColumnRef[];
  /** At most 200 rows by 20 columns, 80 characters per cell. Memory only. */
  samples: string[][];
  /** The row and column (0-based) the tester clicked, when it was a cell. */
  clicked?: { row: number; col: number };
  /** More than one table on the page has these columns: which of them this one is (1 is the first in the page). */
  sameColumns?: { nth: number; of: number };
  partial: { ariaRowCount?: number; virtualized: boolean; paginated: boolean };
  locale: string;
  warnings: string[];
}

/** Panel to content script: start picking a table. `manual` asks for a header row click, then a data row click. */
export interface EnterTablePickerMessage {
  type: 'BHRAMASTRA_ENTER_TABLE_PICKER';
  manual?: boolean;
}

/** Content script to panel: the table the tester picked, or why none was. */
export type TablePickedMessage =
  | { type: 'BHRAMASTRA_TABLE_PICKED'; picked: PickedTable; error?: undefined }
  | { type: 'BHRAMASTRA_TABLE_PICKED'; error: string; picked?: undefined };

/** Panel to content script: evaluate a checkpoint now. `table` is read only when `kind` is `table`. */
export interface EvaluateCheckpointMessage {
  type: 'BHRAMASTRA_EVALUATE_CHECKPOINT';
  kind: CheckpointKind;
  selector: string;
  steps?: LocatorStep[];
  expectedValue: string;
  requireExists?: boolean;
  table?: TableSpec;
}

export interface NewCheckpointInput {
  sessionId: string;
  kind: CheckpointKind;
  pageName?: string;
  selector: string;
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
  expectedValue: string;
  requireExists?: boolean;
  table?: TableSpec;
  pdf?: PdfSpec;
  /**
   * A PDF the tester chose (a downloaded file). Read once, in the panel, and never stored. Without it the bound
   * tab's URL is fetched.
   */
  pdfFile?: Blob;
}

export interface MockStreamUpdate {
  action?: ActionItem;
  /** Id of an earlier action this one supersedes (e.g. the click folded into a double-click). */
  replacesActionId?: string;
  gap?: CaptureGap;
  stepVitals?: StepVitalsRecord[];
  /** The last recorded tab was closed, so the background paused the recording. */
  tabClosed?: true;
  /** The recorder paused the recording by itself, for this reason (`tabClosed` is the first one). */
  pausedReason?: 'tab-closed' | 'browser-restarted';
}

/** Optional on-device AI metadata for a recording. Display/export only; never drives replay. */
export interface SessionAiSummary {
  title: string;
  summary: string;
  tags: string[];
}

/** A typed value exported as `TEST_DATA.<name>`. Secrets carry no value and must come from the environment. */
export interface TestVariable {
  name: string;
  envName: string;
  kind: 'email' | 'phone' | 'card' | 'otp' | 'token' | 'secret' | 'personal';
  secret: boolean;
  fieldLabel: string;
  /** Recorded value for personal data. Empty for secrets and for values removed on sharing: a run must supply it. */
  defaultValue: string;
}
