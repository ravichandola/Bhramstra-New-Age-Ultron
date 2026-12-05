import {
  ActionTarget,
  CheckpointKind,
  ContentActionPayload,
  CoverageGap,
} from '../shared/types';
import { resolveTarget } from './locators';

declare global {
  interface Window {
    __qaRecorderRecordingId?: string;
    __qaRecorderInitialized?: boolean;
  }
}

let paramCounter = 0;
const documentId = crypto.randomUUID();
let pendingInput: { element: HTMLInputElement | HTMLTextAreaElement; hasValue: boolean } | null = null;
let pickerMode = false;

function isSensitiveInput(el: Element): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    return false;
  }
  if (el instanceof HTMLInputElement) {
    if (el.type === 'password') return true;
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac === 'one-time-code' || ac.startsWith('cc-')) return true;
  }
  const hint = `${el.name || ''} ${el.id || ''}`.toLowerCase();
  if (/(otp|pin|cvv|cvc|card|credit|ssn|secret|token)/.test(hint)) {
    return true;
  }
  return false;
}

function sendAction(payload: Omit<ContentActionPayload, 'actionId' | 'recordingId' | 'documentId' | 'timestamp'>): string | null {
  const recordingId = window.__qaRecorderRecordingId;
  if (!recordingId) return null;

  const actionId = crypto.randomUUID();
  chrome.runtime
    .sendMessage({
      type: 'CONTENT_ACTION',
      payload: {
        ...payload,
        actionId,
        recordingId,
        documentId,
        timestamp: Date.now(),
      },
    })
    .catch(() => {});
  return actionId;
}

function sendMetric(
  scope: 'document' | 'action',
  name: string,
  valueMs: number | null,
  status: 'final' | 'provisional' | 'partial' | 'unavailable',
  opts: { actionId?: string; reason?: string; confidence?: 'high' | 'medium' | 'ambiguous' } = {}
): void {
  const recordingId = window.__qaRecorderRecordingId;
  if (!recordingId) return;
  chrome.runtime
    .sendMessage({
      type: 'CONTENT_METRIC',
      metric: {
        recordingId,
        scope,
        documentId,
        actionId: opts.actionId,
        name,
        valueMs,
        source: 'performance-observer',
        status,
        reason: opts.reason,
        confidence: opts.confidence,
      },
    })
    .catch(() => {});
}

function sendGap(reason: CoverageGap['reason'], details: string): void {
  const recordingId = window.__qaRecorderRecordingId;
  if (!recordingId) return;

  chrome.runtime
    .sendMessage({
      type: 'CONTENT_GAP',
      recordingId,
      reason,
      details,
    })
    .catch(() => {});
}

let lastClickAction: { actionId: string; perfTime: number; overlapping: boolean } | null = null;
let dialogShellSeenForAction: string | null = null;
let detailsDataSeenForAction: string | null = null;

function initPerformanceObservers(): void {
  try {
    const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (navEntries.length > 0) {
      const nav = navEntries[0];
      sendMetric('document', 'TTFB', Math.round(nav.responseStart - nav.requestStart), 'final');
    } else {
      sendMetric('document', 'TTFB', null, 'unavailable', { reason: 'Navigation timing not available' });
    }

    const paintEntries = performance.getEntriesByType('paint');
    const fcp = paintEntries.find((e) => e.name === 'first-contentful-paint');
    if (fcp) {
      sendMetric('document', 'FCP', Math.round(fcp.startTime), 'final');
    }

    if (typeof PerformanceObserver !== 'undefined') {
      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) {
          sendMetric('document', 'LCP', Math.round(last.startTime), 'provisional');
        }
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
    }
  } catch {
    // PerformanceObserver may not support all entry types in all contexts
  }

  const mo = new MutationObserver(() => {
    if (!lastClickAction) return;
    const { actionId, perfTime, overlapping } = lastClickAction;
    const confidence = overlapping ? 'ambiguous' : 'high';

    const dialog = document.querySelector('[role="dialog"], .modal-shell');
    if (dialog && dialogShellSeenForAction !== actionId) {
      const rect = dialog.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        dialogShellSeenForAction = actionId;
        sendMetric('action', 'dialog_visible', Math.round(performance.now() - perfTime), 'final', {
          actionId,
          confidence,
        });
      }
    }

    const details = document.querySelector('.modal-data, [data-details-loaded="true"]');
    if (details && detailsDataSeenForAction !== actionId) {
      const rect = details.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        detailsDataSeenForAction = actionId;
        sendMetric('action', 'details_visible', Math.round(performance.now() - perfTime), 'final', {
          actionId,
          confidence,
        });
      }
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
}
function flushPendingInput(): void {
  if (!pendingInput) return;
  const { element, hasValue } = pendingInput;
  pendingInput = null;
  if (!hasValue || isSensitiveInput(element)) return;

  paramCounter += 1;
  sendAction({
    kind: 'fill',
    target: resolveTarget(element),
    valueRedacted: '***',
    parameterRef: `PARAM_${paramCounter}`,
  });
}

function initRecorder(): void {
  if (window.__qaRecorderInitialized) return;
  window.__qaRecorderInitialized = true;

  document.addEventListener(
    'input',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
        return;
      }
      if (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio' || target.type === 'file')) {
        return;
      }
      if (isSensitiveInput(target)) {
        return;
      }
      if (pendingInput && pendingInput.element !== target) {
        flushPendingInput();
      }
      pendingInput = { element: target, hasValue: target.value.length > 0 };
    },
    true
  );

  document.addEventListener(
    'change',
    (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement) {
        if (target.type === 'checkbox' || target.type === 'radio') {
          flushPendingInput();
          sendAction({
            kind: 'check',
            target: resolveTarget(target),
            checked: target.checked,
          });
          return;
        }
        if (target.type === 'file') {
          sendGap('unsupported_action', 'File input selection is not supported in MVP.');
          return;
        }
      }
      if (target instanceof HTMLSelectElement) {
        flushPendingInput();
        paramCounter += 1;
        sendAction({
          kind: 'select',
          target: resolveTarget(target),
          valueRedacted: '***',
          parameterRef: `PARAM_${paramCounter}`,
        });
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
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      flushPendingInput();
      const target = e.target instanceof Element ? e.target : document.body;
      sendAction({
        kind: 'press',
        target: resolveTarget(target),
        key: e.key,
      });
    },
    true
  );

  document.addEventListener(
    'click',
    (e) => {
      const rawTarget = e.target;
      if (!(rawTarget instanceof Element)) return;

      if (pickerMode) {
        e.preventDefault();
        e.stopPropagation();
        pickerMode = false;
        const target = resolveTarget(rawTarget);
        chrome.runtime.sendMessage({ type: 'ELEMENT_PICKED', target }).catch(() => {});
        return;
      }

      const actionable = rawTarget.closest('button, a, [role="button"], [role="link"], input[type="submit"], input[type="button"]');
      if (!actionable) return;

      flushPendingInput();
      const actionId = sendAction({
        kind: 'click',
        target: resolveTarget(actionable),
      });
      if (actionId) {
        const nowPerf = performance.now();
        const overlapping =
          lastClickAction !== null && nowPerf - lastClickAction.perfTime < 500;
        lastClickAction = { actionId, perfTime: nowPerf, overlapping };
      }
    },
    true
  );

  document.addEventListener(
    'dragstart',
    () => {
      sendGap('unsupported_action', 'Drag-and-drop interaction is not supported in MVP.');
    },
    true
  );

  let hoverTimer: number | null = null;
  let lastHoveredEl: Element | null = null;

  document.addEventListener(
    'mouseover',
    (e) => {
      const targetEl = e.target as Element | null;
      const interactive = targetEl?.closest(
        'a, button, [role="menuitem"], [role="button"], [aria-haspopup]'
      );
      if (!interactive || interactive === lastHoveredEl) return;
      if (hoverTimer !== null) {
        window.clearTimeout(hoverTimer);
      }
      hoverTimer = window.setTimeout(() => {
        lastHoveredEl = interactive;
        sendAction({
          kind: 'hover',
          target: resolveTarget(interactive),
        });
        hoverTimer = null;
      }, 450);
    },
    true
  );

  document.addEventListener(
    'mouseout',
    (e) => {
      if (hoverTimer !== null && e.target === lastHoveredEl) {
        window.clearTimeout(hoverTimer);
        hoverTimer = null;
      }
    },
    true
  );

  window.addEventListener('pagehide', () => {
    if (pendingInput?.hasValue) {
      sendGap('navigation_interrupted_capture', 'Navigation interrupted an uncommitted input.');
      pendingInput = null;
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'ENTER_PICKER_MODE') {
      pickerMode = true;
      sendResponse({ ok: true });
      return true;
    }
    if (msg?.type === 'EVALUATE_CHECKPOINT') {
      const { kind, target, expectedValue } = msg as {
        kind: CheckpointKind;
        target: ActionTarget | null;
        expectedValue: string;
      };
      const evaluatedAt = Date.now();
      if (kind === 'url_matches') {
        const actual = location.pathname || '/';
        const passed = actual === expectedValue || actual.includes(expectedValue);
        sendResponse({
          evaluationResult: passed ? 'Passed' : 'Failed',
          observedResult: actual,
          evaluatedAt,
        });
        return true;
      }

      const el = findElementFromTarget(target);
      if (!el) {
        sendResponse({
          evaluationResult: 'Failed',
          observedResult: 'Element not found',
          evaluatedAt,
        });
        return true;
      }

      if (kind === 'visible') {
        const rect = el.getBoundingClientRect();
        const visible = rect.width > 0 && rect.height > 0;
        sendResponse({
          evaluationResult: visible ? 'Passed' : 'Failed',
          observedResult: visible ? 'visible' : 'hidden',
          evaluatedAt,
        });
        return true;
      }

      if (kind === 'enabled') {
        const disabled =
          (el as HTMLButtonElement | HTMLInputElement).disabled === true ||
          el.getAttribute('aria-disabled') === 'true';
        sendResponse({
          evaluationResult: !disabled ? 'Passed' : 'Failed',
          observedResult: !disabled ? 'enabled' : 'disabled',
          evaluatedAt,
        });
        return true;
      }

      if (kind === 'text_matches') {
        const actualText = (el.textContent ?? '').trim().slice(0, 120);
        const passed = actualText.includes(expectedValue);
        sendResponse({
          evaluationResult: passed ? 'Passed' : 'Failed',
          observedResult: actualText,
          evaluatedAt,
        });
        return true;
      }
    }
    return false;
  });
}

function findElementFromTarget(target: ActionTarget | null): Element | null {
  if (!target) return null;
  for (const c of target.candidates) {
    if (c.strategy === 'testId') {
      const el = document.querySelector(`[data-testid="${CSS.escape(c.value)}"]`);
      if (el) return el;
    }
    if (c.strategy === 'scoped' && c.rowContext) {
      const row = document.querySelector(`[data-row-id="${CSS.escape(c.rowContext)}"]`);
      const btn = row?.querySelector('button, a, [role="button"]');
      if (btn) return btn;
    }
    if (c.strategy === 'role') {
      const match = c.value.match(/^(\w+)\[name="(.+)"\]$/);
      if (match) {
        const [, , name] = match;
        const found = Array.from(document.querySelectorAll('button, a, input, select, h1, h2, h3, p, span')).find(
          (node) => (node.textContent ?? '').trim().slice(0, 80) === name
        );
        if (found) return found;
      }
    }
  }
  return null;
  initPerformanceObservers();
}

initRecorder();
