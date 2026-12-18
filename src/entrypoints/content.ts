import { captureLocator, isSolid, matchSteps } from '../locators/engine';
import { domShadowRootOf } from '../locators/domShadowRoot';
import type { LocatorPlan, LocatorStep } from '../locators/types';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { resolveTarget } from '../content/locators';
import { buildUniqueCssPath, sanitizeDiagnosticText } from '../content/locatorUtils';
import { composedTargets, findClickable, insideClosedRoots, pointIn } from '../content/clickTarget';
import { collectHoverRules, hoverTriggerFor, type HoverRule } from '../content/hoverReveal';
import { createInferredClicks, looksLikeControl } from '../content/inferredClick';
import { isNoiseClick, pickPlainTarget } from '../content/plainClick';
import { isTrusted } from '../content/trusted';
import { RECORDER_PREFS_KEY, parseRecorderPrefs, readRecorderPrefs, unsureClicksOn } from '../shared/recorderPrefs';
import { createPressTracker, OPTION_LIKE } from '../content/pressTracker';
import { createScrollTracker } from '../content/scrollReveal';
import { editingHost, editorText, MAX_TYPED } from '../content/editable';
import { createGestureRecorder, createWheelMerger } from '../content/gestureCapture';
import { DRAG_HANDLE, gestureSurfaceFor, looksPersonal } from '../content/gestureSurface';
import type { PointerGesture } from '../gestures/types';
import { createGapReporter, GESTURE_GAP, LONG_VALUE_GAP, MISSED_CLICK_GAP, PDF_GAP, PRINT_GAP, showsPdf, unrecordableReason } from '../content/gaps';
import { evaluateTableCheck, startTablePicker } from '../content/tableChecks';
import { diffSnapshots, takeSnapshot, waitForQuiet, type PageSnapshot } from '../content/outcome';
import {
  applyFrameContext,
  formatClickStep,
  formatContextClickStep,
  formatDoubleClickStep,
  formatHoverStep,
  formatInputStep,
  formatDragStep,
  formatGestureStep,
  formatKeyStep,
  formatSelectStep,
  formatUploadStep,
  getCleanElementLabel,
  shortcutFor,
} from '../content/stepFormatter';
import {
  collectDomSnapshotInPage,
  executeFixtureActionInPage,
  type FixtureActionEvaluationArgs,
} from '../scan/domSnapshotCollector';
import { finalizeDomSnapshot } from '../scan/snapshot';
import { NETWORK_EVENT } from '../collector/networkTracker';
import { PAGE_EVENT, PAGE_HOOKS_SWITCH, type PageHookEvent } from '../collector/pageHooks';
import { classifyValue } from '../testdata/classify';
import { VITALS_COLLECTOR_CHANNEL } from '../collector/vitalsCollector';
import type { VitalsEvent } from '../features/metrics/webVitalsTypes';
import type { ActionKind, ActionPageEvent, CheckpointKind, DropTarget, InferredClick, ScrollReveal } from '../types/session';

/** The page counts as settled after this long without DOM changes; a hard cap avoids waiting forever. */
const OUTCOME_QUIET_MS = 350;
const OUTCOME_MIN_MS = 250;
const OUTCOME_MAX_MS = 5000;
/** Upper bound while a request that started after the action is still in flight. */
const OUTCOME_HARD_MAX_MS = 30_000;

declare global {
  interface Window {
    __bhramastraContentInitialized?: boolean;
  }
}

export interface LiveCapturedPayload {
  id: string;
  recordingId: string;
  kind: ActionKind;
  elementType: string;
  label: string;
  frameLabel?: string;
  frameSelector?: string;
  selector: string;
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
  inputValue?: string;
  durationMs: number;
  result: string;
  timestamp: number;
  externalOrigin?: string;
  dropTarget?: DropTarget;
  position?: { x: number; y: number };
  scrollReveal?: ScrollReveal;
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  // Frames made from a script or `srcdoc` have no address of their own (about:blank); without these two
  // they got no recorder and their clicks were lost. They take the origin of the page that made them.
  matchAboutBlank: true,
  matchOriginAsFallback: true,
  runAt: 'document_idle',
  main() {
    if (window.__bhramastraContentInitialized) return;
    window.__bhramastraContentInitialized = true;

    let activeRecordingId: string | null = null;
    let pickerMode = false;
    let stopTablePicker: (() => void) | null = null;
    let paramCounter = 0;
    const pendingVitalsBuffer: VitalsEvent[] = [];

    let isTopFrameForVitals = true;
    try {
      isTopFrameForVitals = window.self === window.top;
    } catch {
      isTopFrameForVitals = false;
    }

    const forwardVitalsEvent = (recordingId: string, event: VitalsEvent): void => {
      chrome.runtime
        .sendMessage({
          type: 'BHRAMASTRA_CONTENT_VITALS',
          recordingId,
          event,
        })
        .catch(() => {});
    };

    const flushPendingVitals = (recordingId: string | null): void => {
      if (!recordingId || pendingVitalsBuffer.length === 0) return;
      const queued = pendingVitalsBuffer.splice(0, pendingVitalsBuffer.length);
      for (const ev of queued) {
        forwardVitalsEvent(recordingId, ev);
      }
    };

    if (isTopFrameForVitals) {
      window.addEventListener('message', (event) => {
        if (event.source !== window || !event.data || typeof event.data !== 'object') {
          return;
        }
        const msg = event.data as { source?: string; payload?: VitalsEvent };
        if (msg.source !== VITALS_COLLECTOR_CHANNEL || !msg.payload) return;

        if (activeRecordingId) {
          forwardVitalsEvent(activeRecordingId, msg.payload);
        } else {
          pendingVitalsBuffer.push(msg.payload);
          if (pendingVitalsBuffer.length > 100) {
            pendingVitalsBuffer.shift();
          }
        }
      });
    }
    let pendingInput: {
      element: HTMLElement;
      /** The closed component holding the field, which is all a replay can reach. */
      host?: Element;
      value: string;
      startedAt: number;
    } | null = null;
    let hoverTimer: number | null = null;
    let pendingHoverEl: Element | null = null;
    let lastHoveredEl: Element | null = null;

    function createActionId(): string {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
      return `act-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }

    function isSensitiveInput(el: Element): boolean {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        const hints = ['name', 'id', 'aria-label', 'data-testid', 'data-placeholder'].map((key) => el.getAttribute(key) ?? '').join(' ').toLowerCase();
        return editingHost(el) === el && /(password|passcode|otp|\bpin\b|cvv|cvc|card|ssn|secret|token)/.test(hints);
      }
      if (el instanceof HTMLInputElement) {
        if (el.type === 'password') return true;
        const ac = (el.autocomplete || '').toLowerCase();
        if (ac === 'one-time-code' || ac.startsWith('cc-')) return true;
      }
      const hint = `${el.name || ''} ${el.id || ''}`.toLowerCase();
      return /(otp|pin|cvv|cvc|card|credit|ssn|secret|token)/.test(hint);
    }

    const locatorDocumentId = crypto.randomUUID();
    /** The element of the latest locator: the step about to be sent is about it. */
    let pickedElement: Element | null = null;
    /** Reads closed shadow roots too (`chrome.dom`), so locators count and reach elements inside them. */
    const shadowRootOf = domShadowRootOf;
    function pickSelector(el: Element): LocatorPlan {
      pickedElement = el;
      return captureLocator(el, locatorDocumentId, { shadowRootOf });
    }
    const scrolls = createScrollTracker();
    /** Set when the step about to be sent needs the clicked point. */
    let pickedPosition: { x: number; y: number } | undefined;

    function scrollRevealFor(el: Element): ScrollReveal | undefined {
      const revealed = scrolls.claim(el);
      if (!revealed) return undefined;
      const { container, direction } = revealed;
      if (container === document.documentElement || container === document.body) return { direction };
      return { direction, container: buildUniqueCssPath(container) ?? undefined };
    }

    function resolveFrameContext(): { frameLabel?: string; frameSelector?: string } {
      let isSubframe = false;
      try {
        isSubframe = window.self !== window.top;
      } catch {
        isSubframe = true;
      }
      if (!isSubframe) return {};

      try {
        const frameEl = window.frameElement;
        if (frameEl && typeof frameEl.getAttribute === 'function') {
          const testId = frameEl.getAttribute('data-testid')?.trim();
          const id = frameEl.getAttribute('id')?.trim();
          const name = frameEl.getAttribute('name')?.trim();
          const title = frameEl.getAttribute('title')?.trim();
          const aria = frameEl.getAttribute('aria-label')?.trim();

          const frameLabel =
            title || aria || name || (id ? `#${id}` : '') || 'iframe';
          const frameSelector = testId
            ? `iframe[data-testid="${CSS.escape(testId)}"]`
            : id
              ? `iframe#${CSS.escape(id)}`
              : name
                ? `iframe[name="${CSS.escape(name)}"]`
                : title
                  ? `iframe[title="${CSS.escape(title)}"]`
                  : 'iframe';
          return { frameLabel, frameSelector };
        }
      } catch {
        // Cross-origin frameElement access throws SecurityError
      }

      const winName = window.name?.trim();
      const host = window.location.hostname?.trim();
      const frameLabel = winName || host || 'iframe';
      const frameSelector = winName
        ? `iframe[name="${CSS.escape(winName)}"]`
        : host
          ? `iframe[src*="${host}"]`
          : 'iframe';
      return { frameLabel, frameSelector };
    }

    /** A step whose id and starting point were fixed when the click happened, before it was decided to be a step. */
    interface EarlyAction { id: string; baseline: PageSnapshot }
    /** Dialog and permission events that came before their step was sent; they follow it. */
    let heldPageEvents: ActionPageEvent[] = [];
    function sendPageEvent(recordingId: string, actionId: string, event: ActionPageEvent): void {
      chrome.runtime.sendMessage({ type: 'BHRAMASTRA_CONTENT_ACTION_EVENT', recordingId, actionId, event }).catch(() => {});
    }

    function emitAction(
      kind: ActionKind,
      elementType: string,
      label: string,
      selector: string | LocatorPlan,
      result: string,
      durationMs = 0,
      inputValue?: string,
      externalOrigin?: string,
      dropTarget?: DropTarget,
      inferredClick?: InferredClick,
      early?: EarlyAction,
      gesture?: PointerGesture
    ): void {
      if (!activeRecordingId) return;
      const scrollReveal = kind !== 'navigation' && pickedElement ? scrollRevealFor(pickedElement) : undefined;
      const position = pickedPosition;
      pickedElement = null;
      pickedPosition = undefined;
      const frameCtx = resolveFrameContext();
      const formatted = applyFrameContext(
        { elementType, label, result, inputValue },
        frameCtx.frameLabel
      );
      const payload: LiveCapturedPayload = {
        id: early?.id ?? createActionId(),
        recordingId: activeRecordingId,
        kind,
        elementType: formatted.elementType,
        label: sanitizeDiagnosticText(formatted.label),
        frameLabel: frameCtx.frameLabel
          ? sanitizeDiagnosticText(frameCtx.frameLabel)
          : undefined,
        frameSelector: frameCtx.frameSelector,
        selector: typeof selector === 'string' ? selector : selector.selector,
        locator: typeof selector === 'string' ? undefined : selector,
        inputValue: inputValue ? sanitizeDiagnosticText(inputValue) : undefined,
        durationMs: Math.max(0, Math.round(durationMs)),
        result: sanitizeDiagnosticText(formatted.result),
        timestamp: Date.now(),
        ...(externalOrigin ? { externalOrigin } : {}),
        ...(dropTarget ? { dropTarget } : {}),
        ...(gesture ? { gesture } : {}),
        ...(position ? { position } : {}),
        ...(inferredClick ? { inferred: inferredClick } : {}),
        ...(scrollReveal ? { scrollReveal } : {}),
      };
      // Close earlier observations at the current state; it is also this action's starting point.
      const baseline = early?.baseline ?? takeSnapshot();
      if (!early) for (const id of [...pendingOutcomes.keys()]) void finalizeOutcome(id, baseline);
      chrome.runtime
        .sendMessage({ type: 'BHRAMASTRA_CONTENT_ACTION', payload })
        .catch(() => {});
      if (early) {
        for (const event of heldPageEvents) sendPageEvent(payload.recordingId, payload.id, event);
        heldPageEvents = [];
      }
      if (kind !== 'navigation') observeOutcome(payload.recordingId, payload.id, baseline);
      if (kind !== 'navigation') lastAction = { recordingId: payload.recordingId, id: payload.id };
    }

    /** Turn the MAIN-world dialog and permission hooks on only while recording (see pageHooks.ts). */
    const switchPageHooks = (on: boolean) => {
      document.dispatchEvent(new CustomEvent(PAGE_HOOKS_SWITCH, { detail: on ? 'on' : 'off' }));
    };

    /** The step a native dialog or permission request belongs to: the last one this frame recorded. */
    let lastAction: { recordingId: string; id: string; pending?: true } | null = null;
    /** The last click on a plain element recorded as a control, to tell the second click of a double-click. */
    let lastLikelyClick: { target: Element; at: number } | null = null;
    document.addEventListener(PAGE_EVENT, (event) => {
      if (!activeRecordingId) return;
      let data: PageHookEvent;
      try {
        data = JSON.parse(String((event as CustomEvent).detail)) as PageHookEvent;
      } catch {
        return;
      }
      if (data.kind === 'print') return reportGap(activeRecordingId, PRINT_GAP);
      if (data.kind === 'history') {
        chrome.runtime.sendMessage({ type: 'BHRAMASTRA_PAGE_HISTORY', recordingId: activeRecordingId }).catch(() => {});
        return;
      }
      if (!lastAction || lastAction.recordingId !== activeRecordingId) return;
      let pageEvent: ActionPageEvent | null = null;
      if (data.kind === 'permission') {
        pageEvent = { kind: 'permission', permission: data.permission };
      } else if (data.kind === 'dialog' && ['alert', 'confirm', 'prompt'].includes(data.type)) {
        const message = sanitizeDiagnosticText(String(data.message ?? '').slice(0, 300));
        const typed = typeof data.promptText === 'string' ? data.promptText : undefined;
        // A prompt answer that looks like a password, OTP or token is never stored.
        const secret = typed !== undefined && classifyValue(typed, message)?.secret === true;
        pageEvent = {
          kind: 'dialog',
          dialog: {
            type: data.type,
            message,
            accepted: data.accepted === true,
            ...(typed !== undefined && !secret ? { promptText: sanitizeDiagnosticText(typed) } : {}),
            ...(secret ? { promptSecret: true } : {}),
          },
        };
      }
      if (!pageEvent) return;
      if (lastAction.pending) heldPageEvents.push(pageEvent);
      else sendPageEvent(lastAction.recordingId, lastAction.id, pageEvent);
    });

    /** fetch/XHR requests in this frame that have started and not finished, with their start time. */
    const inflightRequests = new Map<number, number>();
    document.addEventListener(NETWORK_EVENT, (event) => {
      try {
        const data = JSON.parse(String((event as CustomEvent).detail)) as { type: string; id: number; t: number };
        if (data.type === 'start') inflightRequests.set(data.id, data.t);
        else inflightRequests.delete(data.id);
      } catch {
        // ignore malformed events
      }
    });
    /** A request started after the action (give or take clock jitter) is probably its consequence. */
    const hasRequestSince = (since: number): boolean => {
      for (const startedAt of inflightRequests.values()) if (startedAt >= since - 50) return true;
      return false;
    };

    /** Observations still waiting for the page to settle, keyed by action id. */
    const pendingOutcomes = new Map<string, { recordingId: string; baseline: PageSnapshot; cancel: () => void }>();

    /** Diff now and report. Used when the page settles, when the next action starts, and on Stop/Pause/unload. */
    function finalizeOutcome(actionId: string, current: PageSnapshot = takeSnapshot()): Promise<unknown> {
      const pending = pendingOutcomes.get(actionId);
      if (!pending) return Promise.resolve();
      pendingOutcomes.delete(actionId);
      pending.cancel();
      try {
        const outcome = diffSnapshots(pending.baseline, current);
        if (!outcome || activeRecordingId !== pending.recordingId) return Promise.resolve();
        return chrome.runtime
          .sendMessage({ type: 'BHRAMASTRA_CONTENT_OUTCOME', recordingId: pending.recordingId, actionId, outcome })
          .catch(() => {});
      } catch {
        return Promise.resolve();
      }
    }

    function finalizeAllOutcomes(): Promise<unknown> {
      const now = takeSnapshot();
      return Promise.all([...pendingOutcomes.keys()].map((id) => finalizeOutcome(id, now)));
    }

    /**
     * Watch what this action changes. Earlier actions are closed first at the current state, so a
     * later step's effects are never blamed on an earlier one.
     */
    function observeOutcome(recordingId: string, actionId: string, baseline: PageSnapshot): void {
      const started = Date.now();
      let cancelled = false;
      let current: { cancel: () => void } | null = null;
      pendingOutcomes.set(actionId, {
        recordingId,
        baseline,
        cancel: () => {
          cancelled = true;
          current?.cancel();
        },
      });
      // Close once the page is quiet AND something changed, and no request this action started is
      // still running. A slow API call leaves the page quiet with nothing to see, so an empty diff
      // keeps waiting (up to 5s, or 30s while its request is in flight).
      const step = (): void => {
        const quiet = waitForQuiet(document, { quietMs: OUTCOME_QUIET_MS, minMs: OUTCOME_MIN_MS, maxMs: OUTCOME_MAX_MS });
        current = quiet;
        void quiet.done.then(() => {
          if (cancelled || !pendingOutcomes.has(actionId)) return;
          const elapsed = Date.now() - started;
          // The action's own request is still running: its response may still change the page.
          if (hasRequestSince(started) && elapsed < OUTCOME_HARD_MAX_MS) return step();
          const changed = diffSnapshots(baseline, takeSnapshot()) !== null;
          if (changed || elapsed >= OUTCOME_MAX_MS) void finalizeOutcome(actionId);
          else step();
        });
      };
      step();
    }

    /** Origin of the off-app page a link click leads to, or undefined for same-origin / non-http links. */
    function externalOriginOf(el: Element): string | undefined {
      const href = el.closest('a[href]')?.getAttribute('href');
      if (!href) return undefined;
      try {
        const url = new URL(href, location.href);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
        return url.origin !== location.origin ? url.origin : undefined;
      } catch {
        return undefined;
      }
    }

    /** The host-point fallback targets the host, which may itself sit in a closed root; the point step needs no opened roots. */
    const withoutClosedShadow = ({ closedShadow: _closed, ...plan }: LocatorPlan): LocatorPlan => plan;

    function flushPendingInput(): void {
      if (!pendingInput) return;
      const { element, startedAt, host } = pendingInput;
      let { value } = pendingInput;
      pendingInput = null;
      if (editingHost(element) === element) value = editorText(element);
      if (!value || !activeRecordingId) return;
      if (value.length > MAX_TYPED) {
        value = value.slice(0, MAX_TYPED);
        reportGap(activeRecordingId, LONG_VALUE_GAP);
      }

      paramCounter += 1;
      const paramRef = `PARAM_${paramCounter}`;
      const sensitive = isSensitiveInput(element);
      const step = formatInputStep(element, value, sensitive, paramRef);
      let locator = pickSelector(element);
      // A real locator inside the closed root replays by role and name; without one, the host and its point stand in.
      if (host && !isSolid(locator)) {
        locator = { ...withoutClosedShadow(pickSelector(host)), unsupported: 'Inside a closed shadow root: replays by clicking the recorded point on its host and typing.' };
        const box = element.getBoundingClientRect();
        pickedPosition = pointIn(host, box.left + box.width / 2, box.top + box.height / 2);
      }
      emitAction(
        'input',
        step.elementType,
        step.label,
        locator,
        step.result,
        Date.now() - startedAt,
        step.inputValue
      );
    }

    const reportGap = createGapReporter((recordingId, reason) => {
      chrome.runtime
        .sendMessage({ type: 'BHRAMASTRA_CONTENT_GAP', recordingId, reason, route: location.pathname || '/' })
        .catch(() => {});
    });
    const inferred = createInferredClicks();
    /** Writes what is still waiting (a removed option, a click whose effect is being watched) before a later step. */
    function settlePending(): void {
      pressed.flush();
      inferred.flush();
    }

    /** Whether clicks the recorder is unsure about become steps (Record settings). On unless a person switched it off. */
    let recordUnsure = true;
    void readRecorderPrefs().then((prefs) => { recordUnsure = unsureClicksOn(prefs); });
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === 'local' && changes[RECORDER_PREFS_KEY]) recordUnsure = unsureClicksOn(parseRecorderPrefs(changes[RECORDER_PREFS_KEY].newValue));
    });
    /** How far the pointer went between press and release of the gesture that ends in the click being handled. */
    let gestureMoved = false;
    /** The click being finished in the page's own handlers: `handled` is read once they have run. */
    let plainWatch: { event: Event; arrived: boolean; prevented: boolean } | null = null;
    window.addEventListener('click', (e) => {
      if (plainWatch && plainWatch.event === e) {
        plainWatch.arrived = true;
        plainWatch.prevented = e.defaultPrevented;
      }
    });

    /**
     * A click on a plain element is a step at once, marked likely or unsure (see plainClick.ts). A click that names
     * nothing is blank: the old watcher decides whether the page reacted.
     */
    function recordPlainClick(e: MouseEvent, targets: Element[], rawTarget: Element): void {
      const recordingId = activeRecordingId;
      if (!recordingId) return;
      const moved = gestureMoved;
      gestureMoved = false;
      // The second click of a double-click selects the word under it; that is not a selection to ignore when the
      // first click was recorded as a control.
      const secondClick = e.detail === 2 && !moved && lastLikelyClick !== null && Date.now() - lastLikelyClick.at < 1500 && lastLikelyClick.target.contains(rawTarget);
      const noise = isNoiseClick({ trusted: isTrusted(e), detail: e.detail, moved, selection: secondClick ? null : window.getSelection(), target: rawTarget, x: e.clientX, y: e.clientY });
      if (noise) return;
      const pick = pickPlainTarget(targets, window);
      if ('blank' in pick) return watchPlainClick(rawTarget);
      const target = pick.target;
      flushPendingInput();
      const step = e.detail === 2 ? formatDoubleClickStep(target) : formatClickStep(target);
      const locator = pickSelector(target);
      const commit = (inferredClick: InferredClick, early?: EarlyAction) => {
        if (activeRecordingId !== recordingId) return;
        if (inferredClick.confidence === 'likely') lastLikelyClick = { target, at: Date.now() };
        recordHoverReveal(target);
        pickedElement = target;
        emitAction('click', step.elementType, step.label, locator, step.result, 0, undefined, externalOriginOf(target), undefined, inferredClick, early);
      };
      if (pick.confidence === 'likely') return commit({ confidence: pick.confidence, signals: pick.signals });
      // Switched off: a click with no sign is a step only if the page visibly reacts, as before. The watcher has to
      // start now, before the page's own handlers run.
      if (!recordUnsure) return watchPlainClick(target);
      // Nothing about the element says it is a control; the page may still have acted on the click. Its own handlers
      // run before the decision below, so the step's starting point is taken now, and a dialog they open is held
      // for the step.
      const early: EarlyAction = { id: createActionId(), baseline: takeSnapshot() };
      for (const id of [...pendingOutcomes.keys()]) void finalizeOutcome(id, early.baseline);
      lastAction = { recordingId, id: early.id, pending: true };
      heldPageEvents = [];
      const watch = { event: e as Event, arrived: false, prevented: false };
      plainWatch = watch;
      setTimeout(() => {
        if (plainWatch === watch) plainWatch = null;
        const handled = watch.prevented || !watch.arrived;
        const final: InferredClick = handled ? { confidence: 'likely', signals: [...pick.signals, 'handled'] } : { confidence: pick.confidence, signals: pick.signals };
        if (activeRecordingId !== recordingId) return;
        commit(final, early);
      }, 0);
    }

    /**
     * A click on something that is neither button nor link is a step when the page reacts to it. A block too big or
     * too wordy to be a control is not recorded; if the page changes, a coverage gap says so.
     */
    function watchPlainClick(target: Element): void {
      const recordingId = activeRecordingId;
      if (!recordingId || editingHost(target) || target.closest('input, textarea, select, label')) return;
      const control = looksLikeControl(target);
      const clickedAt = Date.now();
      // While an earlier step is still settling, a change elsewhere or a request may be its doing.
      const busy = pendingOutcomes.size > 0;
      const baseline = takeSnapshot();
      const step = formatClickStep(target);
      const locator = control ? captureLocator(target, locatorDocumentId, { shadowRootOf }) : null;
      const pageChanged = () => !busy && (hasRequestSince(clickedAt) || diffSnapshots(baseline, takeSnapshot()) !== null);
      inferred.watch(
        target,
        () => {
          if (activeRecordingId !== recordingId) return;
          if (!locator) return reportGap(recordingId, MISSED_CLICK_GAP);
          pickedElement = target;
          emitAction('click', step.elementType, step.label, locator, step.result);
        },
        pageChanged
      );
    }

    /** Events inside a closed shadow root stop at its host, so typing there is heard on the root itself. */
    const heardRoots = new WeakSet<ShadowRoot>();
    function listenInClosedRoot(host: Element): void {
      const root = host instanceof HTMLElement ? chrome.dom?.openOrClosedShadowRoot?.(host) : null;
      if (!root || root.mode !== 'closed' || heardRoots.has(root)) return;
      heardRoots.add(root);
      root.addEventListener('input', (e) => {
        const field = e.target;
        if (!activeRecordingId || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
        if (field instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(field.type)) return;
        settlePending();
        if (pendingInput && pendingInput.element !== field) flushPendingInput();
        pendingInput = { element: field, host, value: field.value, startedAt: pendingInput?.element === field ? pendingInput.startedAt : Date.now() };
      }, true);
      root.addEventListener('focusout', () => flushPendingInput(), true);
    }
    document.addEventListener('focusin', (e) => {
      const first = e.composedPath()[0];
      if (activeRecordingId && first instanceof Element) listenInClosedRoot(first);
    }, true);

    function reportPdf(): void {
      if (activeRecordingId && showsPdf(document)) reportGap(activeRecordingId, PDF_GAP);
    }

    /** A click inside a closed root is recorded by its own locator when that is solid; otherwise it clicks the host at the same point. */
    function recordClosedClick(host: Element, inner: Element, e: MouseEvent): void {
      flushPendingInput();
      const step = formatClickStep(inner);
      const own = pickSelector(inner);
      // A role and name inside the closed root replay by locator, whatever the layout does.
      if (isSolid(own)) {
        emitAction('click', step.elementType, step.label, own, step.result);
        return;
      }
      const locator = pickSelector(host);
      pickedPosition = pointIn(host, e.clientX, e.clientY);
      emitAction('click', step.elementType, step.label, { ...withoutClosedShadow(locator), unsupported: 'Inside a closed shadow root: replays as a click at the recorded point on its host.' }, step.result);
    }

    let hoverRules: { sheets: number; rules: HoverRule[] } | null = null;
    function recordHoverReveal(actionable: Element): void {
      const sheets = document.styleSheets;
      if (!sheets?.length) return;
      if (hoverRules?.sheets !== sheets.length) hoverRules = { sheets: sheets.length, rules: collectHoverRules(sheets) };
      const trigger = hoverTriggerFor(actionable, hoverRules.rules);
      if (!trigger || trigger === lastHoveredEl) return;
      lastHoveredEl = trigger;
      const step = formatHoverStep(trigger);
      emitAction('hover', step.elementType, step.label, pickSelector(trigger), step.result);
    }

    const pressed = createPressTracker<{ step: ReturnType<typeof formatClickStep>; locator: LocatorPlan }>(({ step, locator }) => {
      emitAction('click', step.elementType, step.label, locator, step.result);
    });
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!activeRecordingId || pickerMode || e.button !== 0) return;
        settlePending();
        const option = composedTargets(e.composedPath()).find((el) => el.matches(OPTION_LIKE));
        // Captured now: the widget may remove the option before any click.
        if (option) pressed.press(option, () => ({ step: formatClickStep(option), locator: captureLocator(option, locatorDocumentId, { shadowRootOf }) }));
      },
      true
    );
    document.addEventListener('pointerup', () => pressed.release(), true);
    document.addEventListener(
      'scroll',
      (e) => {
        if (!activeRecordingId) return;
        const container = e.target instanceof Element ? e.target : document.documentElement;
        scrolls.scrolled(container);
      },
      true
    );

    function findHoverTrigger(rawTarget: Element): Element | null {
      const direct = rawTarget.closest(
        '[aria-haspopup="menu"], [aria-haspopup="true"], [aria-expanded], [role="menuitem"], [data-nav-role="signin"], [data-hover-menu]'
      );
      if (
        direct &&
        !(direct instanceof HTMLInputElement || direct instanceof HTMLTextAreaElement)
      ) {
        return direct;
      }

      const menuContainer = rawTarget.closest('li, [class*="nav-item"], [class*="menu-item"]');
      if (
        menuContainer &&
        menuContainer.querySelector('ul, [role="menu"], .nav-flyout, [class*="submenu"], [class*="dropdown-menu"]')
      ) {
        const trigger = menuContainer.querySelector(':scope > a, :scope > button, :scope > [role="button"]');
        if (trigger && trigger.contains(rawTarget)) {
          return trigger;
        }
      }
      return null;
    }

    document.addEventListener(
      'input',
      (e) => {
        if (!activeRecordingId) return;
        const target = e.composedPath()[0] ?? e.target;
        const editor = editingHost(target);
        const element = editor ?? (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : null);
        if (!element) {
          return;
        }
        settlePending();
        if (
          target instanceof HTMLInputElement &&
          (target.type === 'checkbox' || target.type === 'radio' || target.type === 'file')
        ) {
          return;
        }
        if (pendingInput && pendingInput.element !== element) {
          flushPendingInput();
        }
        pendingInput = {
          element,
          // An editor is read when the step is written: reading its text on every key forces a layout.
          value: editor ? '' : (element as HTMLInputElement).value,
          startedAt: pendingInput?.element === element ? pendingInput.startedAt : Date.now(),
        };
      },
      true
    );

    document.addEventListener(
      'change',
      (e) => {
        if (!activeRecordingId) return;
        const target = e.composedPath()[0] ?? e.target;
        if (target instanceof HTMLInputElement) {
          if (target.type === 'checkbox' || target.type === 'radio') {
            flushPendingInput();
            const step = formatClickStep(target, target.checked);
            emitAction('click', step.elementType, step.label, pickSelector(target), step.result);
            return;
          }
          if (target.type === 'file') {
            flushPendingInput();
            // Record file *names* only; contents never leave the page.
            const names = Array.from(target.files ?? []).map((file) => file.name);
            if (names.length === 0) return;
            const step = formatUploadStep(target, names);
            emitAction('input', step.elementType, step.label, pickSelector(target), step.result, 0, step.inputValue);
            return;
          }
        }
        if (target instanceof HTMLSelectElement) {
          flushPendingInput();
          const selectedText = target.selectedOptions[0]?.textContent?.trim() ?? target.value;
          const step = formatSelectStep(target, selectedText);
          emitAction(
            'input',
            step.elementType,
            step.label,
            pickSelector(target),
            step.result,
            0,
            step.inputValue
          );
          return;
        }
        flushPendingInput();
      },
      true
    );

    document.addEventListener(
      'blur',
      (e) => {
        if (pendingInput && e.target === pendingInput.element) {
          flushPendingInput();
        }
      },
      true
    );

    document.addEventListener(
      'keydown',
      (e) => {
        if (!activeRecordingId) return;
        // Enter that confirms an IME candidate (Japanese, Chinese, Korean) is part of the typing, not a key press.
        if (e.isComposing || e.keyCode === 229) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        const target = rawTarget instanceof Element ? rawTarget : document.body;
        const key = shortcutFor(e, target);
        if (!key) return;
        settlePending();
        // Shift+Enter in an editor is a line break, which the typed text already holds.
        if (key === 'Enter' && e.shiftKey && editingHost(target)) return;
        flushPendingInput();
        const step = formatKeyStep(target, key);
        emitAction('click', step.elementType, step.label, pickSelector(target), step.result);
      },
      true
    );

    document.addEventListener(
      'mouseover',
      (e) => {
        if (!activeRecordingId || pickerMode) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element)) return;

        const trigger = findHoverTrigger(rawTarget);
        if (!trigger || trigger === pendingHoverEl || trigger === lastHoveredEl) return;

        if (hoverTimer !== null) {
          window.clearTimeout(hoverTimer);
        }
        pendingHoverEl = trigger;
        hoverTimer = window.setTimeout(() => {
          hoverTimer = null;
          pendingHoverEl = null;
          if (!activeRecordingId || pickerMode) return;
          lastHoveredEl = trigger;
          const step = formatHoverStep(trigger);
          emitAction(
            'hover',
            step.elementType,
            step.label,
            pickSelector(trigger),
            step.result
          );
        }, 450);
      },
      true
    );

    document.addEventListener(
      'mouseout',
      (e) => {
        const related = e.relatedTarget instanceof Element ? e.relatedTarget : null;
        if (pendingHoverEl && (!related || !pendingHoverEl.contains(related))) {
          if (hoverTimer !== null) {
            window.clearTimeout(hoverTimer);
            hoverTimer = null;
          }
          pendingHoverEl = null;
        }
        if (lastHoveredEl && (!related || !lastHoveredEl.contains(related))) {
          lastHoveredEl = null;
        }
      },
      true
    );

    document.addEventListener(
      'click',
      (e) => {
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element)) return;

        if (pickerMode) {
          e.preventDefault();
          e.stopPropagation();
          pickerMode = false;
          const locator = pickSelector(rawTarget);
          const picked = {
            selector: locator.selector || buildUniqueCssPath(rawTarget) || rawTarget.tagName.toLowerCase(),
            locator,
            label: getCleanElementLabel(rawTarget, rawTarget.tagName.toLowerCase()),
            sampleText: sanitizeDiagnosticText((rawTarget.textContent ?? '').trim().slice(0, 80)),
            currentUrl: location.pathname || '/',
          };
          chrome.runtime
            .sendMessage({ type: 'BHRAMASTRA_ELEMENT_PICKED', picked })
            .catch(() => {});
          return;
        }

        if (!activeRecordingId || Date.now() < suppressClickUntil) return;
        // A closed shadow root shows only its host; the extension may look inside to name what was clicked.
        const openOrClosed = (el: Element) => (el instanceof HTMLElement ? chrome.dom?.openOrClosedShadowRoot?.(el) : null);
        const deep = insideClosedRoots(composedTargets(e.composedPath()), e.clientX, e.clientY, openOrClosed);
        const found = findClickable(deep.targets);
        pressed.clicked(found ?? deep.targets.find((el) => el.matches(OPTION_LIKE)) ?? null);
        settlePending();
        reportPdf();
        if (deep.host) {
          listenInClosedRoot(deep.host);
          // Clicking into a field is not a step; what is typed there is.
          if (!found && deep.targets[0]!.matches('input, textarea')) return;
          recordClosedClick(deep.host, found ?? deep.targets[0]!, e);
          return;
        }
        const actionable = found;
        if (!actionable) {
          const unrecordable = unrecordableReason(rawTarget);
          if (unrecordable) reportGap(activeRecordingId, unrecordable);
          else recordPlainClick(e, deep.targets, rawTarget);
          return;
        }
        recordHoverReveal(actionable);

        flushPendingInput();
        // The 2nd click of a double-click arrives with detail === 2. The 1st click was
        // already recorded; the exporter collapses the pair into one dblclick().
        const isCheckable = actionable instanceof HTMLInputElement;
        const step =
          e.detail === 2 && !isCheckable
            ? formatDoubleClickStep(actionable)
            : formatClickStep(actionable);
        // A download link saves a file instead of navigating: the replay waits for the download.
        const startsDownload = actionable.closest('a[download]') !== null;
        const opensNewTab =
          !startsDownload &&
          actionable.closest('a[target="_blank"]') !== null &&
          !(e.metaKey || e.ctrlKey || e.shiftKey);
        const locator = pickSelector(actionable);
        if (actionable.localName === 'canvas' && e.detail > 0) pickedPosition = pointIn(actionable, e.clientX, e.clientY);
        emitAction(
          'click',
          step.elementType,
          step.label,
          locator,
          startsDownload ? `${step.result} (starts a download)` : opensNewTab ? `${step.result} (opens in new tab)` : step.result,
          0,
          undefined,
          externalOriginOf(actionable)
        );
      },
      true
    );

    // Drag and drop becomes one step: the dragged element, the drop zone, and where in it the pointer let go.
    // HTML5 drags (draggable=true) replay with dragTo(); libraries that follow the pointer instead (dnd-kit,
    // react-beautiful-dnd, SortableJS fallback, kanban boards) replay with a real press, move and release.
    const DROP_ZONE = '[data-testid], [data-rbd-droppable-id], [data-droppable], [role], [aria-label], [id], li, td, section';
    let dragSource: Element | null = null;
    /** A drag just finished: the click the browser may fire on a common ancestor is not a step. */
    let suppressClickUntil = 0;

    const dropPosition = (zone: Element, x: number, y: number) => {
      const r = zone.getBoundingClientRect();
      const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 100) / 100));
      return r.width > 0 && r.height > 0 ? { x: clamp((x - r.left) / r.width), y: clamp((y - r.top) / r.height) } : { x: 0.5, y: 0.5 };
    };
    const emitDrag = (source: Element, zone: Element, mode: 'html5' | 'mouse', x: number, y: number) => {
      const step = formatDragStep(source, zone);
      const zoneLocator = pickSelector(zone);
      emitAction('click', step.elementType, step.label, pickSelector(source), step.result, 0, undefined, undefined, {
        selector: zoneLocator.selector,
        locator: zoneLocator,
        label: sanitizeDiagnosticText(step.targetName),
        mode,
        position: dropPosition(zone, x, y),
      });
    };

    document.addEventListener(
      'dragstart',
      (e) => {
        if (pointerDrag) pointerDrag.native = true;
        if (!activeRecordingId || pickerMode) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element)) return;
        flushPendingInput();
        dragSource = rawTarget.closest('[draggable="true"]') ?? rawTarget;
      },
      true
    );
    document.addEventListener(
      'drop',
      (e) => {
        const source = dragSource;
        dragSource = null;
        if (!activeRecordingId || !source) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element) || source.contains(rawTarget)) return;
        // The drop zone is the nearest element a person (and a locator) would name, not an inner text node wrapper.
        emitDrag(source, rawTarget.closest(DROP_ZONE) ?? rawTarget, 'html5', e.clientX, e.clientY);
      },
      true
    );
    document.addEventListener('dragend', () => { dragSource = null; }, true);

    let pointerDrag: { source: Element; x: number; y: number; moved: boolean; native: boolean; transform: string; rect: DOMRect } | null = null;
    document.addEventListener(
      'pointerdown',
      (e) => {
        pointerDrag = null;
        gestureMoved = false;
        if (!activeRecordingId || pickerMode || e.button !== 0 || !e.isPrimary) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element)) return;
        // Typing, selecting text and sliders are not drags.
        if (rawTarget.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
        const source = rawTarget.closest(DRAG_HANDLE) ?? rawTarget;
        pointerDrag = { source, x: e.clientX, y: e.clientY, moved: false, native: false, transform: getComputedStyle(source).transform, rect: source.getBoundingClientRect() };
      },
      true
    );
    document.addEventListener(
      'pointermove',
      (e) => {
        if (pointerDrag && !pointerDrag.moved && (e.buttons & 1) === 1 && Math.hypot(e.clientX - pointerDrag.x, e.clientY - pointerDrag.y) > 8) pointerDrag.moved = true;
      },
      true
    );
    /** The pointer followed a drag library, not a text selection: a known handle, a grab cursor, or the element moved. */
    const followedPointer = (drag: NonNullable<typeof pointerDrag>): boolean => {
      if ((window.getSelection()?.toString() ?? '').trim()) return false;
      if (drag.source.closest(DRAG_HANDLE)) return true;
      for (let el: Element | null = drag.source, i = 0; el && i < 4; el = el.parentElement, i += 1) {
        if (/^(grab|grabbing|move)$/.test(getComputedStyle(el).cursor)) return true;
      }
      const rect = drag.source.getBoundingClientRect();
      return getComputedStyle(drag.source).transform !== drag.transform || Math.abs(rect.left - drag.rect.left) + Math.abs(rect.top - drag.rect.top) > 4;
    };
    document.addEventListener(
      'pointerup',
      (e) => {
        const drag = pointerDrag;
        pointerDrag = null;
        gestureMoved = drag?.moved ?? false;
        if (!drag || !drag.moved || drag.native || !activeRecordingId || pickerMode || !followedPointer(drag)) return;
        const sourceText = (drag.source.textContent ?? '').trim();
        // Under the pointer: skip the dragged element and a floating copy of it (drag overlays) to find where it landed.
        const zoneEl = document.elementsFromPoint(e.clientX, e.clientY).find((el) => {
          if (el === document.documentElement || el === document.body || drag.source.contains(el) || el.contains(drag.source)) return false;
          const floating = el.closest('[style*="position: fixed"], [style*="position:fixed"]');
          return !(floating && sourceText && (floating.textContent ?? '').trim() === sourceText);
        });
        if (!zoneEl) return;
        flushPendingInput();
        suppressClickUntil = Date.now() + 400;
        emitDrag(drag.source, zoneEl.closest(DROP_ZONE) ?? zoneEl, 'mouse', e.clientX, e.clientY);
      },
      true
    );

    // A drag, stroke or long press on a canvas, chart or other pointer surface is one step with its path. It wins
    // over the drag branch above, so the browser's click at the release point is not recorded as well.
    const gestures = createGestureRecorder();
    const emitGesture = (surface: Element, gesture: PointerGesture) => {
      const step = formatGestureStep(surface, gesture);
      const end = gesture.type === 'path' ? gesture.path[gesture.path.length - 1]! : gesture.at;
      flushPendingInput();
      const locator = pickSelector(surface);
      pickedPosition = { x: end[0], y: end[1] };
      emitAction('click', step.elementType, step.label, locator, step.result, 0, undefined, undefined, undefined, undefined, undefined, gesture);
    };
    const wheels = createWheelMerger((surface, gesture) => {
      if (activeRecordingId) emitGesture(surface, gesture);
    });
    let otherPointer: { id: number; x: number; y: number } | null = null;
    document.addEventListener(
      'pointerdown',
      (e) => {
        gestures.cancel();
        wheels.flush();
        otherPointer = null;
        if (!activeRecordingId || pickerMode) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element) || rawTarget.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
        const surface = gestureSurfaceFor(composedTargets(e.composedPath()));
        if (!surface) return;
        if (!e.isPrimary) {
          reportGap(activeRecordingId, GESTURE_GAP);
          return;
        }
        if (e.button === 1) otherPointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
        if (e.button !== 0) return;
        pointerDrag = null;
        gestures.start(e, surface);
      },
      true
    );
    document.addEventListener(
      'pointermove',
      (e) => {
        if (gestures.active()) gestures.move(e);
        else if (otherPointer && e.pointerId === otherPointer.id && e.buttons !== 0 && Math.hypot(e.clientX - otherPointer.x, e.clientY - otherPointer.y) > 8 && activeRecordingId) {
          otherPointer = null;
          reportGap(activeRecordingId, GESTURE_GAP);
        }
      },
      true
    );
    document.addEventListener(
      'pointerup',
      (e) => {
        otherPointer = null;
        if (!gestures.active()) return;
        const done = gestures.end(e);
        if (!done || !activeRecordingId || pickerMode) return;
        suppressClickUntil = Date.now() + 400;
        emitGesture(done.surface, looksPersonal(done.surface) ? { ...done.gesture, personal: true } : done.gesture);
      },
      true
    );
    document.addEventListener('pointercancel', () => { gestures.cancel(); otherPointer = null; }, true);
    document.addEventListener(
      'wheel',
      (e) => {
        if (!activeRecordingId || pickerMode) return;
        const surface = gestureSurfaceFor(composedTargets(e.composedPath()));
        if (surface) wheels.add(e, surface);
      },
      { capture: true, passive: true }
    );

    document.addEventListener(
      'contextmenu',
      (e) => {
        if (!activeRecordingId || pickerMode) return;
        const rawTarget = e.composedPath()[0] ?? e.target;
        if (!(rawTarget instanceof Element)) return;
        flushPendingInput();
        const target = findClickable(composedTargets(e.composedPath())) ?? rawTarget;
        const step = formatContextClickStep(target);
        emitAction('click', step.elementType, step.label, pickSelector(target), step.result);
      },
      true
    );

    window.addEventListener('pagehide', () => {
      gestures.cancel();
      wheels.reset();
      flushPendingInput();
      void finalizeAllOutcomes();
    });

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'BHRAMASTRA_FLUSH_OUTCOMES') {
        // Sent just before Pause/Stop so the last step's outcome is not lost.
        settlePending();
        flushPendingInput();
        void finalizeAllOutcomes().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (msg?.type === 'BHRAMASTRA_SET_RECORDING') {
        activeRecordingId = typeof msg.recordingId === 'string' ? msg.recordingId : null;
        switchPageHooks(activeRecordingId !== null);
        if (activeRecordingId) {
          flushPendingVitals(activeRecordingId);
          reportPdf();
        } else {
          for (const pending of pendingOutcomes.values()) pending.cancel();
          pendingOutcomes.clear();
          pendingVitalsBuffer.length = 0;
          pendingInput = null;
          gestures.cancel();
          wheels.reset();
          pickerMode = false;
          if (hoverTimer !== null) {
            window.clearTimeout(hoverTimer);
            hoverTimer = null;
          }
          pendingHoverEl = null;
          lastHoveredEl = null;
          scrolls.reset();
          inferred.reset();
        }
        sendResponse({ ok: true });
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_ENTER_PICKER') {
        pickerMode = true;
        sendResponse({ ok: true });
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_CANCEL_TABLE_PICKER') {
        stopTablePicker?.();
        stopTablePicker = null;
        pickerMode = false;
        sendResponse({ ok: true });
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_ENTER_TABLE_PICKER') {
        stopTablePicker?.();
        // The recorder must not log the hover or click that points at a table, as it does not for the element picker.
        pickerMode = true;
        stopTablePicker = startTablePicker({
          manual: msg.manual === true,
          documentId: locatorDocumentId,
          onDone: (result) => {
            stopTablePicker = null;
            pickerMode = false;
            chrome.runtime.sendMessage({ type: 'BHRAMASTRA_TABLE_PICKED', ...result }).catch(() => {});
          },
        });
        sendResponse({ ok: true });
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_EVALUATE_CHECKPOINT' && msg.kind === 'table') {
        void evaluateTableCheck({ table: msg.table, selector: msg.selector, steps: msg.steps }).then(sendResponse);
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_EVALUATE_CHECKPOINT') {
        const { kind, selector, expectedValue, steps, requireExists } = msg as {
          kind: CheckpointKind;
          requireExists?: boolean;
          selector: string;
          steps?: LocatorStep[];
  locator?: LocatorPlan;
  sourceTabId?: number;
  sourceFrameId?: number;
          expectedValue: string;
        };

        if (kind === 'url_matches') {
          const actual = `${location.pathname || '/'}${location.search || ''}`;
          const passed =
            expectedValue.length > 0 &&
            (actual === expectedValue || actual.includes(expectedValue));
          sendResponse({
            status: passed ? 'pass' : 'fail',
            actualValue: actual,
          });
          return true;
        }

        if (kind === 'count') {
          let actual = -1;
          try {
            actual = document.querySelectorAll(selector).length;
          } catch {
            actual = -1;
          }
          sendResponse({
            status: actual >= 0 && String(actual) === expectedValue.trim() ? 'pass' : 'fail',
            actualValue: String(Math.max(actual, 0)),
          });
          return true;
        }

        let el: Element | null = null;
        if (steps && steps.length > 0) {
          try {
            el = matchSteps(steps, document, shadowRootOf)[0] ?? null;
          } catch {
            el = null;
          }
        } else if (selector) {
          const roleMatch = selector.match(/^role=([a-z]+)\[name="(.+)"\]$/i);
          if (roleMatch?.[2]) {
            const name = roleMatch[2];
            el =
              Array.from(
                document.querySelectorAll(
                  'button, a, input, select, [role], h1, h2, h3'
                )
              ).find(
                (node) =>
                  (node.getAttribute('aria-label')?.trim() ||
                    node.textContent?.trim() ||
                    (node as HTMLInputElement).value?.trim() ||
                    '') === name
              ) ?? null;
          } else {
            try {
              el = document.querySelector(selector);
            } catch {
              el = null;
            }
          }
        }
        if (!el) {
          // Playwright's toBeHidden() also passes for a missing element, which would turn a wrong
          // locator green. So Hidden needs the element to exist unless the tester opted out.
          sendResponse(
            kind === 'hidden' && requireExists === false
              ? { status: 'pass', actualValue: 'Element not present' }
              : kind === 'hidden'
                ? { status: 'fail', actualValue: 'Element not found: nothing to be hidden. Check the locator, or allow a removed element.' }
                : { status: 'fail', actualValue: 'Element not found' }
          );
          return true;
        }

        if (kind === 'enabled') {
          // Same rule as toBeEnabled(): native :disabled, or aria-disabled on it / an ancestor.
          const disabled = el.matches(':disabled') || el.closest('[aria-disabled="true"]') !== null;
          sendResponse({
            status: disabled ? 'fail' : 'pass',
            actualValue: disabled ? 'Element disabled' : 'Element enabled',
          });
          return true;
        }

        if (kind === 'text_contains') {
          const fullText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          const needle = expectedValue.replace(/\s+/g, ' ').trim();
          sendResponse({
            status: needle.length > 0 && fullText.includes(needle) ? 'pass' : 'fail',
            actualValue: fullText.slice(0, 120) || '(empty)',
          });
          return true;
        }

        if (kind === 'text_equals') {
          const fullText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          const actualText = fullText.slice(0, 120);
          // Must agree with the exported assertion: exact text, or a prefix match when
          // the picked sample was truncated to 120 characters.
          const passed =
            expectedValue.length >= 120
              ? fullText.includes(expectedValue)
              : fullText === expectedValue.replace(/\s+/g, ' ').trim();
          sendResponse({
            status: passed ? 'pass' : 'fail',
            actualValue: actualText || '(empty)',
          });
          return true;
        }

        // Same rule as toBeVisible(): non-empty box and not visibility:hidden.
        const rect = el.getBoundingClientRect();
        const visible =
          rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        const wantHidden = kind === 'hidden';
        sendResponse({
          status: visible !== wantHidden ? 'pass' : 'fail',
          actualValue: visible ? 'Visible in viewport' : 'Element hidden',
        });
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_LOCATOR_PREVIEW') {
        if (msg.documentId !== locatorDocumentId) {
          sendResponse({ ok: false, error: 'The recorded document has changed. Record this step again to validate its locator.' });
          return true;
        }
        try {
          const matches = matchSteps(msg.steps, document, shadowRootOf);
          for (const el of matches.slice(0, 20)) {
            const box = el.getBoundingClientRect();
            const overlay = document.createElement('div');
            Object.assign(overlay.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483647', border: '3px solid #7c3aed', background: '#7c3aed22', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
            document.documentElement.appendChild(overlay);
            setTimeout(() => overlay.remove(), 1600);
          }
          sendResponse({ ok: true, count: matches.length });
        } catch { sendResponse({ ok: false, error: 'Unable to validate this locator.' }); }
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_SCAN_SNAPSHOT') {
        let isTopFrame = true;
        try {
          isTopFrame = window.self === window.top;
        } catch {
          isTopFrame = false;
        }
        if (!isTopFrame) {
          sendResponse({ ok: false, isTopFrame: false, runId: msg.runId });
          return true;
        }
        const raw = collectDomSnapshotInPage(msg.options ?? {});
        const snapshot = finalizeDomSnapshot(raw);
        sendResponse({
          ok: true,
          runId: msg.runId,
          requestId: msg.requestId,
          snapshot,
        });
        return true;
      }

      if (msg?.type === 'BHRAMASTRA_SCAN_FIXTURE_ACTION') {
        let isTopFrame = true;
        try {
          isTopFrame = window.self === window.top;
        } catch {
          isTopFrame = false;
        }
        if (!isTopFrame) {
          sendResponse({ ok: false, isTopFrame: false, runId: msg.runId });
          return true;
        }
        const args: FixtureActionEvaluationArgs = {
          rule: msg.rule,
          expectedPathname: msg.expectedPathname,
          blockedConcepts: Array.isArray(msg.blockedConcepts) ? msg.blockedConcepts : [],
          denySelectors: Array.isArray(msg.denySelectors) ? msg.denySelectors : [],
          budgetMs: typeof msg.budgetMs === 'number' ? msg.budgetMs : 800,
        };
        void executeFixtureActionInPage(args)
          .then((result) => {
            sendResponse({ ok: true, runId: msg.runId, result });
          })
          .catch(() => {
            sendResponse({
              ok: false,
              runId: msg.runId,
              error: 'Fixture action evaluation failed',
            });
          });
        return true;
      }

      return false;
    });

    chrome.runtime
      .sendMessage({ type: 'BHRAMASTRA_GET_CAPTURE_STATE' })
      .then((res: unknown) => {
        if (
          res &&
          typeof res === 'object' &&
          'recordingId' in res &&
          typeof (res as { recordingId?: unknown }).recordingId === 'string'
        ) {
          activeRecordingId = (res as { recordingId: string }).recordingId;
          switchPageHooks(true);
          reportPdf();
          flushPendingVitals(activeRecordingId);
        }
      })
      .catch(() => {});
  },
});
