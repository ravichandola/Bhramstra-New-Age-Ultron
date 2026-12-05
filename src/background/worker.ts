import {
  SCHEMA_VERSION,
  ActionRecord,
  ActionTarget,
  CheckpointKind,
  CheckpointRecord,
  ContentActionPayload,
  CoverageGap,
  MetricRecord,
  NetworkEvidence,
  Recording,
  RecordedEvent,
  PanelToWorkerMessage,
  TestCaseRevision,
  WorkerStateResponse,
} from '../shared/types';
import {
  getOrigin,
  isSupportedPageUrl,
  sanitizeDiagnosticText,
  sanitizeRoute,
} from '../shared/sanitize';
import {
  appendActionDeduplicated,
  appendEventDeduplicated,
  computeActiveDurationMs,
  deleteRecordingAndEvents,
  getActionsForRecording,
  getCheckpointsForRecording,
  getEventsForRecording,
  getLatestRecording,
  getMetricsForRecording,
  getNetworkForRecording,
  getRevision,
  saveCheckpoint,
  saveMetric,
  saveNetworkEvidence,
  saveRecording,
  saveRevision,
  updateAction,
} from '../storage/journeyStore';

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
}

let hydrationPromise: Promise<Recording | null> | null = null;

async function hydrateFromStorage(): Promise<Recording | null> {
  const latest = await getLatestRecording();
  if (!latest) return null;

  if (latest.state === 'recording' || latest.state === 'paused') {
    try {
      await chrome.tabs.get(latest.tabId);
    } catch {
      const now = Date.now();
      const updated = closeOpenSegment(latest, now);
      updated.state = 'interrupted';
      updated.stoppedAt = now;
      updated.collectorStatus = {
        lifecycle: 'unavailable',
        reason: 'Bound tab or browser was closed',
      };
      updated.gaps.push({
        gapId: crypto.randomUUID(),
        timestamp: now,
        reason: 'browser_closed',
        details: 'Session interrupted after tab or browser closure.',
      });
      await saveRecording(updated);
      await appendLifecycleEvent(updated.recordingId, 'SESSION_INTERRUPTED', {
        details: 'Tab or browser closed',
      });
      return updated;
    }
  }
  return latest;
}

function getHydratedRecording(): Promise<Recording | null> {
  if (!hydrationPromise) {
    hydrationPromise = hydrateFromStorage().finally(() => {
      hydrationPromise = null;
    });
  }
  return hydrationPromise;
}

function closeOpenSegment(recording: Recording, now: number): Recording {
  const segments = recording.segments.map((seg) =>
    seg.endedAt === null ? { ...seg, endedAt: now } : seg
  );
  return { ...recording, segments };
}

async function appendLifecycleEvent(
  recordingId: string,
  type: RecordedEvent['type'],
  opts: { eventId?: string; route?: string; details?: string } = {}
): Promise<boolean> {
  const existing = await getEventsForRecording(recordingId);
  const nextSeq =
    existing.length > 0 ? existing[existing.length - 1].sequence + 1 : 1;
  const event: RecordedEvent = {
    eventId: opts.eventId ?? crypto.randomUUID(),
    recordingId,
    sequence: nextSeq,
    timestamp: Date.now(),
    type,
    route: opts.route,
    details: opts.details ? sanitizeDiagnosticText(opts.details) : undefined,
  };
  return appendEventDeduplicated(event);
}

async function injectContentRecorder(tabId: number, recordingId: string): Promise<void> {
  if (!chrome.scripting) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (id: string) => {
        (window as unknown as { __qaRecorderRecordingId?: string }).__qaRecorderRecordingId = id;
      },
      args: [recordingId],
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
  } catch {
    // Tab may not be injectable
  }
}

async function broadcastState(recording: Recording | null): Promise<void> {
  const actions = recording ? await getActionsForRecording(recording.recordingId) : [];
  const checkpoints = recording
    ? await getCheckpointsForRecording(recording.recordingId)
    : [];
  const payload: WorkerStateResponse = {
    ok: true,
    recording,
    actions,
    checkpoints,
    activeDurationMs: computeActiveDurationMs(recording),
  };
  chrome.runtime
    .sendMessage({ type: 'STATE_UPDATED', payload })
    .catch(() => {
      // Side panel may be closed
    });
}

async function handleStartRecording(
  eventId?: string
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (current && (current.state === 'recording' || current.state === 'paused')) {
    return {
      ok: false,
      error: 'A recording session is already active.',
      recording: current,
      actions: await getActionsForRecording(current.recordingId),
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const [activeTab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });

  if (!activeTab?.id || !isSupportedPageUrl(activeTab.url)) {
    return {
      ok: false,
      error: 'Active tab is not a supported http/https page.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const origin = getOrigin(activeTab.url!);
  if (!origin) {
    return {
      ok: false,
      error: 'Could not determine origin for active tab.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const now = Date.now();
  const recordingId = crypto.randomUUID();
  const recording: Recording = {
    schemaVersion: SCHEMA_VERSION,
    recordingId,
    tabId: activeTab.id,
    tabTitle: sanitizeDiagnosticText(activeTab.title ?? 'Untitled tab'),
    allowedOrigin: origin,
    entryRoute: sanitizeRoute(activeTab.url!),
    state: 'recording',
    startedAt: now,
    stoppedAt: null,
    segments: [
      {
        segmentId: crypto.randomUUID(),
        startedAt: now,
        endedAt: null,
      },
    ],
    collectorStatus: {
      lifecycle: 'active',
    },
    gaps: [],
    requiresExplicitResume: false,
  };

  await saveRecording(recording);
  await appendLifecycleEvent(recordingId, 'SESSION_STARTED', {
    eventId,
    route: recording.entryRoute,
  });
  await injectContentRecorder(activeTab.id, recordingId);
  await broadcastState(recording);

  return {
    ok: true,
    recording,
    actions: [],
    activeDurationMs: computeActiveDurationMs(recording),
  };
}

async function handlePauseRecording(
  eventId?: string
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (!current || current.state !== 'recording') {
    return {
      ok: false,
      error: 'No active recording to pause.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const now = Date.now();
  const updated = closeOpenSegment(current, now);
  updated.state = 'paused';
  updated.collectorStatus = {
    lifecycle: 'suspended',
    reason: 'Paused by tester',
  };

  await saveRecording(updated);
  await appendLifecycleEvent(updated.recordingId, 'SESSION_PAUSED', {
    eventId,
  });
  await broadcastState(updated);

  return {
    ok: true,
    recording: updated,
    actions: await getActionsForRecording(updated.recordingId),
    activeDurationMs: computeActiveDurationMs(updated),
  };
}

async function handleResumeRecording(
  eventId?: string
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (!current || current.state !== 'paused') {
    return {
      ok: false,
      error: 'No paused recording to resume.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  // Verify bound tab is on allowedOrigin before resuming
  try {
    const tab = await chrome.tabs.get(current.tabId);
    const origin = tab.url ? getOrigin(tab.url) : null;
    if (origin !== current.allowedOrigin) {
      return {
        ok: false,
        error: `Bound tab must return to ${current.allowedOrigin} before resuming.`,
        recording: current,
        actions: await getActionsForRecording(current.recordingId),
        activeDurationMs: computeActiveDurationMs(current),
      };
    }
  } catch {
    return {
      ok: false,
      error: 'Bound tab is no longer available.',
      recording: current,
      actions: await getActionsForRecording(current.recordingId),
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const now = Date.now();
  const updated: Recording = {
    ...current,
    state: 'recording',
    requiresExplicitResume: false,
    collectorStatus: {
      lifecycle: 'active',
    },
    segments: [
      ...current.segments,
      {
        segmentId: crypto.randomUUID(),
        startedAt: now,
        endedAt: null,
      },
    ],
  };

  await saveRecording(updated);
  await appendLifecycleEvent(updated.recordingId, 'SESSION_RESUMED', {
    eventId,
  });
  await injectContentRecorder(updated.tabId, updated.recordingId);
  await broadcastState(updated);

  return {
    ok: true,
    recording: updated,
    actions: await getActionsForRecording(updated.recordingId),
    activeDurationMs: computeActiveDurationMs(updated),
  };
}

async function handleStopRecording(
  eventId?: string,
  simulateCollectorFailure?: boolean
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (
    !current ||
    (current.state !== 'recording' && current.state !== 'paused')
  ) {
    return {
      ok: false,
      error: 'No active or paused recording to stop.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const now = Date.now();
  const updated = closeOpenSegment(current, now);
  updated.state = 'stopped';
  updated.stoppedAt = now;
  updated.requiresExplicitResume = false;

  if (simulateCollectorFailure) {
    updated.collectorStatus = {
      lifecycle: 'unavailable',
      reason: 'Collector failed during stop; prefix finalized.',
    };
    updated.gaps.push({
      gapId: crypto.randomUUID(),
      timestamp: now,
      reason: 'collector_failure',
      details: 'Collector failed during stop; captured prefix preserved.',
    });
  } else {
    updated.collectorStatus = {
      lifecycle: 'unavailable',
      reason: 'Recording stopped',
    };
  }

  await saveRecording(updated);
  await appendLifecycleEvent(updated.recordingId, 'SESSION_STOPPED', {
    eventId,
  });
  await broadcastState(updated);

  return {
    ok: true,
    recording: updated,
    actions: await getActionsForRecording(updated.recordingId),
    activeDurationMs: computeActiveDurationMs(updated),
  };
}

async function handleDeleteRecording(
  recordingId: string
): Promise<WorkerStateResponse> {
  await deleteRecordingAndEvents(recordingId);
  const latest = await getLatestRecording();
  await broadcastState(latest);
  return {
    ok: true,
    recording: latest,
    actions: latest ? await getActionsForRecording(latest.recordingId) : [],
    activeDurationMs: computeActiveDurationMs(latest),
  };
}

async function handleContentAction(
  payload: ContentActionPayload,
  sender: chrome.runtime.MessageSender
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (
    !current ||
    current.state !== 'recording' ||
    current.recordingId !== payload.recordingId ||
    sender.tab?.id !== current.tabId ||
    (sender.tab?.url && getOrigin(sender.tab.url) !== current.allowedOrigin)
  ) {
    return {
      ok: false,
      error: 'Action rejected: invalid recording, tab, or origin.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  const existing = await getActionsForRecording(current.recordingId);
  const nextSeq =
    existing.length > 0 ? existing[existing.length - 1].sequence + 1 : 1;

  const sanitizedTarget = payload.target
    ? {
        ...payload.target,
        candidates: payload.target.candidates.map((c) => ({
          ...c,
          value: sanitizeDiagnosticText(c.value),
          rowContext: c.rowContext
            ? sanitizeDiagnosticText(c.rowContext)
            : undefined,
        })),
      }
    : null;

  const record: ActionRecord = {
    actionId: payload.actionId,
    recordingId: current.recordingId,
    documentId: payload.documentId,
    sequence: nextSeq,
    timestamp: payload.timestamp,
    kind: payload.kind,
    target: sanitizedTarget,
    valueRedacted: payload.valueRedacted,
    parameterRef: payload.parameterRef,
    checked: payload.checked,
    key: payload.key,
  };

  await appendActionDeduplicated(record);
  await broadcastState(current);
  return {
    ok: true,
    recording: current,
    actions: await getActionsForRecording(current.recordingId),
    activeDurationMs: computeActiveDurationMs(current),
  };
}

async function buildStateResponse(
  ok: boolean,
  recording: Recording | null,
  error?: string
): Promise<WorkerStateResponse> {
  const actions = recording
    ? await getActionsForRecording(recording.recordingId)
    : [];
  const checkpoints = recording
    ? await getCheckpointsForRecording(recording.recordingId)
    : [];
  const metrics = recording
    ? await getMetricsForRecording(recording.recordingId)
    : [];
  const network = recording
    ? await getNetworkForRecording(recording.recordingId)
    : [];
  const revision = recording
    ? await getRevision(recording.recordingId)
    : null;
  return {
    ok,
    error,
    recording,
    actions,
    checkpoints,
    metrics,
    network,
    revision,
    activeDurationMs: computeActiveDurationMs(recording),
  };
}

async function handleAddCheckpoint(
  stepId: string,
  kind: CheckpointKind,
  target: ActionTarget | null,
  expectedValue: string
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (!current) {
    return buildStateResponse(false, null, 'No recording session found.');
  }

  const sanitizedExpected =
    kind === 'url_matches'
      ? sanitizeRoute(expectedValue)
      : sanitizeDiagnosticText(expectedValue);

  let evaluationResult: CheckpointRecord['evaluationResult'] = 'Not evaluated';
  let observedResult = 'App state has passed';
  let evaluatedAt = Date.now();
  const addedInReview = current.state !== 'recording';

  if (current.state === 'recording') {
    try {
      const evalRes = (await chrome.tabs.sendMessage(current.tabId, {
        type: 'EVALUATE_CHECKPOINT',
        kind,
        target,
        expectedValue: sanitizedExpected,
      })) as {
        evaluationResult: CheckpointRecord['evaluationResult'];
        observedResult: string;
        evaluatedAt: number;
      };
      evaluationResult = evalRes.evaluationResult;
      observedResult = sanitizeDiagnosticText(evalRes.observedResult);
      evaluatedAt = evalRes.evaluatedAt;
    } catch {
      evaluationResult = 'Not evaluated';
      observedResult = 'Unable to evaluate against live tab';
    }
  }

  const checkpoint: CheckpointRecord = {
    checkpointId: crypto.randomUUID(),
    recordingId: current.recordingId,
    stepId,
    kind,
    target,
    expectedValue: sanitizedExpected,
    approvalState: 'approved',
    observedResult,
    evaluationResult,
    evaluatedAt,
    addedInReview,
  };

  await saveCheckpoint(checkpoint);
  await broadcastState(current);
  return buildStateResponse(true, current);
}

async function handleApproveCheckpoint(
  checkpointId: string
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (!current) return buildStateResponse(false, null, 'No recording found.');
  const list = await getCheckpointsForRecording(current.recordingId);
  const cp = list.find((c) => c.checkpointId === checkpointId);
  if (!cp) return buildStateResponse(false, current, 'Checkpoint not found.');

  let evaluationResult = cp.evaluationResult;
  let observedResult = cp.observedResult;
  let evaluatedAt = Date.now();

  if (current.state === 'recording') {
    try {
      const evalRes = (await chrome.tabs.sendMessage(current.tabId, {
        type: 'EVALUATE_CHECKPOINT',
        kind: cp.kind,
        target: cp.target,
        expectedValue: cp.expectedValue,
      })) as {
        evaluationResult: CheckpointRecord['evaluationResult'];
        observedResult: string;
        evaluatedAt: number;
      };
      evaluationResult = evalRes.evaluationResult;
      observedResult = sanitizeDiagnosticText(evalRes.observedResult);
      evaluatedAt = evalRes.evaluatedAt;
    } catch {
      evaluationResult = 'Not evaluated';
    }
  }

  await saveCheckpoint({
    ...cp,
    approvalState: 'approved',
    evaluationResult,
    observedResult,
    evaluatedAt,
  });
  await broadcastState(current);
  return buildStateResponse(true, current);
}

async function handleEditCheckpointExpected(
  checkpointId: string,
  expectedValue: string
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (!current) return buildStateResponse(false, null, 'No recording found.');
  const list = await getCheckpointsForRecording(current.recordingId);
  const cp = list.find((c) => c.checkpointId === checkpointId);
  if (!cp) return buildStateResponse(false, current, 'Checkpoint not found.');

  // Do NOT rewrite original evaluationResult or observedResult
  await saveCheckpoint({
    ...cp,
    expectedValue:
      cp.kind === 'url_matches'
        ? sanitizeRoute(expectedValue)
        : sanitizeDiagnosticText(expectedValue),
  });
  await broadcastState(current);
  return buildStateResponse(true, current);
}

async function handleContentGap(
  recordingId: string,
  reason: CoverageGap['reason'],
  details: string,
  sender: chrome.runtime.MessageSender
): Promise<WorkerStateResponse> {
  const current = await getHydratedRecording();
  if (
    !current ||
    current.state !== 'recording' ||
    current.recordingId !== recordingId ||
    sender.tab?.id !== current.tabId ||
    (sender.tab?.url && getOrigin(sender.tab.url) !== current.allowedOrigin)
  ) {
    return {
      ok: false,
      error: 'Gap rejected: invalid recording or tab.',
      recording: current,
      actions: current ? await getActionsForRecording(current.recordingId) : [],
      activeDurationMs: computeActiveDurationMs(current),
    };
  }

  current.gaps.push({
    gapId: crypto.randomUUID(),
    timestamp: Date.now(),
    reason,
    details: sanitizeDiagnosticText(details),
  });
  await saveRecording(current);
  await broadcastState(current);
  return {
    ok: true,
    recording: current,
    actions: await getActionsForRecording(current.recordingId),
    activeDurationMs: computeActiveDurationMs(current),
  };
}

chrome.runtime.onMessage.addListener(
  (message: PanelToWorkerMessage, sender, sendResponse) => {
    (async () => {
      try {
        switch (message.type) {
          case 'GET_STATE': {
            const recording = await getHydratedRecording();
            sendResponse(await buildStateResponse(true, recording));
            break;
          }
          case 'START_RECORDING':
            sendResponse(await handleStartRecording(message.eventId));
            break;
          case 'PAUSE_RECORDING':
            sendResponse(await handlePauseRecording(message.eventId));
            break;
          case 'RESUME_RECORDING':
            sendResponse(await handleResumeRecording(message.eventId));
            break;
          case 'STOP_RECORDING':
            sendResponse(
              await handleStopRecording(
                message.eventId,
                message.simulateCollectorFailure
              )
            );
            break;
          case 'DELETE_RECORDING':
            sendResponse(await handleDeleteRecording(message.recordingId));
            break;
          case 'CONTENT_ACTION':
            sendResponse(await handleContentAction(message.payload, sender));
            break;
          case 'CONTENT_GAP':
            sendResponse(
              await handleContentGap(
                message.recordingId,
                message.reason,
                message.details,
                sender
              )
            );
            break;
          case 'START_ELEMENT_PICKER': {
            const current = await getHydratedRecording();
            if (current && current.state === 'recording') {
              await chrome.tabs
                .sendMessage(current.tabId, { type: 'ENTER_PICKER_MODE' })
                .catch(() => {});
            }
            sendResponse(await buildStateResponse(true, current));
            break;
          }
          case 'ELEMENT_PICKED': {
            chrome.runtime
              .sendMessage({
                type: 'ELEMENT_PICKED_FOR_PANEL',
                target: message.target,
              })
              .catch(() => {});
            const current = await getHydratedRecording();
            sendResponse(await buildStateResponse(true, current));
            break;
          }
          case 'ADD_CHECKPOINT':
            sendResponse(
              await handleAddCheckpoint(
                message.stepId,
                message.kind,
                message.target,
                message.expectedValue
              )
            );
            break;
          case 'APPROVE_CHECKPOINT':
            sendResponse(await handleApproveCheckpoint(message.checkpointId));
            break;
          case 'EDIT_CHECKPOINT_EXPECTED':
            sendResponse(
              await handleEditCheckpointExpected(
                message.checkpointId,
                message.expectedValue
              )
            );
            break;
          case 'CONTENT_METRIC': {
            const current = await getHydratedRecording();
            if (
              current &&
              current.state === 'recording' &&
              current.recordingId === message.metric.recordingId
            ) {
              const metric: MetricRecord = {
                ...message.metric,
                metricId: message.metric.metricId ?? crypto.randomUUID(),
                reason: message.metric.reason
                  ? sanitizeDiagnosticText(message.metric.reason)
                  : undefined,
              };
              await saveMetric(metric);
              await broadcastState(current);
            }
            sendResponse(await buildStateResponse(true, current));
            break;
          }
          case 'ENABLE_NETWORK_DEBUGGER': {
            const current = await getHydratedRecording();
            if (!current || current.state !== 'recording') {
              sendResponse(
                await buildStateResponse(false, current, 'No active recording.')
              );
              break;
            }
            try {
              await chrome.debugger.detach({ tabId: current.tabId }).catch(() => {});
              await chrome.debugger.attach({ tabId: current.tabId }, '1.3');
              await chrome.debugger.sendCommand(
                { tabId: current.tabId },
                'Network.enable'
              );
              sendResponse(await buildStateResponse(true, current));
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              await saveMetric({
                metricId: crypto.randomUUID(),
                recordingId: current.recordingId,
                scope: 'network',
                documentId: 'network',
                name: 'network_evidence',
                valueMs: null,
                source: 'chrome-debugger',
                status: 'unavailable',
                reason: errMsg || 'Debugger permission denied or unavailable',
              });
              await broadcastState(current);
              sendResponse(
                await buildStateResponse(
                  false,
                  current,
                  `Network debugger unavailable (${errMsg}); functional recording continues.`
                )
              );
            }
            break;
          }
          case 'SAVE_REVISION': {
            await saveRevision(message.revision);
            const current = await getHydratedRecording();
            await broadcastState(current);
            sendResponse(await buildStateResponse(true, current));
            break;
          }
          default:
            sendResponse({
              ok: false,
              error: 'Unknown message type',
              recording: null,
              actions: [],
              activeDurationMs: 0,
            } satisfies WorkerStateResponse);
        }
      } catch (err) {
        sendResponse({
          ok: false,
          error: sanitizeDiagnosticText(
            err instanceof Error ? err.message : String(err)
          ),
          recording: null,
          actions: [],
          activeDurationMs: 0,
        } satisfies WorkerStateResponse);
      }
    })();
    return true;
  }
);

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const current = await getHydratedRecording();
  if (
    !current ||
    current.tabId !== tabId ||
    (current.state !== 'recording' && current.state !== 'paused')
  ) {
    return;
  }

  const now = Date.now();
  const updated = closeOpenSegment(current, now);
  updated.state = 'interrupted';
  updated.stoppedAt = now;
  updated.collectorStatus = {
    lifecycle: 'unavailable',
    reason: 'Target tab was closed',
  };
  updated.gaps.push({
    gapId: crypto.randomUUID(),
    timestamp: now,
    reason: 'tab_closed',
    details: 'Target tab closed during recording.',
  });

  await saveRecording(updated);
  await appendLifecycleEvent(updated.recordingId, 'SESSION_INTERRUPTED', {
    details: 'Target tab closed',
  });
  broadcastState(updated);
});

async function handleNavigation(
  tabId: number,
  frameId: number,
  url: string
): Promise<void> {
  if (frameId !== 0) return;

  const current = await getHydratedRecording();
  if (
    !current ||
    current.tabId !== tabId ||
    (current.state !== 'recording' && current.state !== 'paused')
  ) {
    return;
  }

  const origin = getOrigin(url);
  const route = sanitizeRoute(url);

  if (origin === current.allowedOrigin) {
    if (current.state === 'recording') {
      await appendLifecycleEvent(
        current.recordingId,
        'SAME_ORIGIN_NAVIGATION',
        { route }
      );
      await injectContentRecorder(tabId, current.recordingId);

      // Correlate with recent click/press or record standalone navigation
      const actions = await getActionsForRecording(current.recordingId);
      const now = Date.now();
      const lastAction = [...actions]
        .reverse()
        .find(
          (a) =>
            (a.kind === 'click' ||
              (a.kind === 'press' && a.key === 'Enter')) &&
            !a.navigationOutcome &&
            now - a.timestamp < 1500
        );
      let linkedStepId = '';
      if (lastAction) {
        await updateAction({ ...lastAction, navigationOutcome: route });
        linkedStepId = lastAction.actionId;
      } else {
        const latest = actions[actions.length - 1];
        if (
          latest &&
          latest.navigationOutcome === route &&
          (latest.kind === 'navigation' || now - latest.timestamp < 3000)
        ) {
          return;
        }
        const nextSeq = latest ? latest.sequence + 1 : 1;
        const navActionId = crypto.randomUUID();
        linkedStepId = navActionId;
        await appendActionDeduplicated({
          actionId: navActionId,
          recordingId: current.recordingId,
          documentId: 'nav',
          sequence: nextSeq,
          timestamp: now,
          kind: 'navigation',
          target: null,
          navigationOutcome: route,
        });
      }
      // Draft checkpoint suggestion for route change (requires explicit approval)
      await saveCheckpoint({
        checkpointId: crypto.randomUUID(),
        recordingId: current.recordingId,
        stepId: linkedStepId,
        kind: 'url_matches',
        target: null,
        expectedValue: route,
        approvalState: 'draft',
        observedResult: route,
        evaluationResult: 'Not evaluated',
        evaluatedAt: now,
        addedInReview: false,
      });
      await broadcastState(current);
    }
    return;
  }

  // Left configured origin: suspend collection and record a coverage gap
  if (current.state === 'recording') {
    const now = Date.now();
    const updated = closeOpenSegment(current, now);
    updated.state = 'paused';
    updated.requiresExplicitResume = true;
    updated.collectorStatus = {
      lifecycle: 'suspended',
      reason: 'Left configured origin',
    };
    updated.gaps.push({
      gapId: crypto.randomUUID(),
      timestamp: now,
      reason: 'left_allowed_origin',
      details: `Navigated away from ${current.allowedOrigin}; collection suspended.`,
    });

    await saveRecording(updated);
    await appendLifecycleEvent(updated.recordingId, 'ORIGIN_LEFT', {
      details: `Left ${current.allowedOrigin}`,
    });
    broadcastState(updated);
  }
}

chrome.webNavigation.onCommitted.addListener((details) => {
  handleNavigation(details.tabId, details.frameId, details.url).catch(() => {});
});

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  handleNavigation(details.tabId, details.frameId, details.url).catch(() => {});
});

const pendingNetworkRequests = new Map<
  string,
  { url: string; startTime: number; method: string }
>();

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (!source.tabId || !params) return;
  const p = params as Record<string, unknown>;

  if (method === 'Network.requestWillBeSent') {
    const requestId = p.requestId as string | undefined;
    const timestamp = p.timestamp as number | undefined;
    const req = p.request as { url?: string; method?: string } | undefined;
    if (requestId && typeof timestamp === 'number' && req?.url) {
      pendingNetworkRequests.set(requestId, {
        url: req.url,
        startTime: timestamp,
        method: req.method || 'GET',
      });
    }
    return;
  }

  if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
    const requestId = p.requestId as string | undefined;
    const timestamp = p.timestamp as number | undefined;
    if (!requestId || typeof timestamp !== 'number') return;
    const entry = pendingNetworkRequests.get(requestId);
    if (!entry) return;
    pendingNetworkRequests.delete(requestId);

    const durationMs = Math.max(0, Math.round((timestamp - entry.startTime) * 1000));
    getHydratedRecording()
      .then((current) => {
        if (!current || current.state !== 'recording' || current.tabId !== source.tabId) {
          return;
        }
        let label = entry.url;
        try {
          const parsed = new URL(entry.url);
          label = `${entry.method} ${parsed.pathname}`;
        } catch {
          label = `${entry.method} ${entry.url}`;
        }
        return saveMetric({
          metricId: crypto.randomUUID(),
          recordingId: current.recordingId,
          scope: 'network',
          documentId: 'network',
          name: label,
          valueMs: method === 'Network.loadingFailed' ? null : durationMs,
          source: 'chrome-debugger',
          status: method === 'Network.loadingFailed' ? 'unavailable' : 'final',
          reason: method === 'Network.loadingFailed' ? 'Network request failed' : undefined,
        });
      })
      .catch(() => {});
  }
});
