import { CHECKPOINT_KIND_LABELS } from '../shared/checkpointKinds';
import {
  clearSessionDatabase,
  clearSessionRunsHistory,
  db,
  listSessionRunSnapshots,
  saveSessionRunSnapshot,
} from '../storage/db';
import { correlateStepsAndVitals } from '../collector/stepVitalsWindow';
import { DEFAULT_VITALS_CONFIG } from '../features/metrics/webVitalsThresholds';
import { rateMetric } from '../features/metrics/metricsUtils';
import { checkPdfNow } from '../pdf/read';
import type {
  CoreVitalName,
  NavigationType,
  StepVitalsRecord,
  VitalSample,
  VitalsEvent,
} from '../features/metrics/webVitalsTypes';
import type {
  ActionItem,
  ActionKind,
  CaptureGap,
  CheckpointItem,
  MockStreamUpdate,
  NewCheckpointInput,
  PickedElement,
  PickedTable,
  RecordingRunSnapshot,
  RecordingSession,
  SessionSnapshot,
  StoredVitalsEvent,
  TargetApp,
} from '../types/session';
import type { SessionService } from './sessionService';

export const MOCK_TARGETS: TargetApp[] = [
  {
    id: 'qa',
    label: 'QA',
    origin: 'qa.example.com',
    entryRoute: '/orders',
  },
  {
    id: 'staging',
    label: 'Staging',
    origin: 'staging.example.com',
    entryRoute: '/orders',
  },
  {
    id: 'uat',
    label: 'UAT',
    origin: 'uat.example.com',
    entryRoute: '/orders',
  },
];

interface SeedTemplate {
  kind: ActionKind;
  elementType: string;
  label: string;
  selector: string;
  inputValue?: string;
  durationMs: number;
  result: string;
  verified?: boolean;
}

const STREAM_TEMPLATES: SeedTemplate[] = [
  {
    kind: 'click',
    elementType: 'button',
    label: 'Click on "Sign in" button',
    selector: '[data-testid="sign-in-btn"]',
    durationMs: 120,
    result: 'Clicked button "Sign in"',
    verified: true,
  },
  {
    kind: 'input',
    elementType: 'text box',
    label: 'Enter PARAM_1 in "Email" text box',
    selector: 'input[name="email"]',
    durationMs: 84,
    result: 'Masked value → PARAM_1',
  },
  {
    kind: 'navigation',
    elementType: 'navigation',
    label: 'Navigate to /dashboard',
    selector: 'a[href="/dashboard"]',
    durationMs: 210,
    result: 'Route changed → /dashboard',
    verified: true,
  },
  {
    kind: 'click',
    elementType: 'button',
    label: 'Click on "Filter pending orders" button',
    selector: '[data-testid="filter-pending"]',
    durationMs: 95,
    result: 'Clicked button "Filter pending orders"',
  },
  {
    kind: 'click',
    elementType: 'button',
    label: 'Click on "Create report" button',
    selector: 'button.create-report-cta',
    durationMs: 148,
    result: 'Clicked button "Create report"',
    verified: true,
  },
  {
    kind: 'input',
    elementType: 'search box',
    label: 'Enter "ORD-100" in "Order reference" search box',
    selector: '#order-filter',
    inputValue: 'ORD-100',
    durationMs: 62,
    result: 'Entered "ORD-100"',
  },
  {
    kind: 'navigation',
    elementType: 'navigation',
    label: 'Navigate to /checkout',
    selector: '[data-testid="proceed-checkout"]',
    durationMs: 185,
    result: 'Route changed → /checkout',
  },
];

const PICKED_ELEMENTS: PickedElement[] = [
  {
    selector: '[data-testid="report-title"]',
    label: 'Report title heading',
    sampleText: 'Monthly Orders Summary',
    currentUrl: '/orders',
  },
  {
    selector: '[data-testid="order-status-badge"]',
    label: 'Order status badge',
    sampleText: 'Confirmed',
    currentUrl: '/orders/pending',
  },
  {
    selector: 'button[data-testid="submit-order"]',
    label: 'Submit order CTA',
    sampleText: 'Place order',
    currentUrl: '/checkout',
  },
];

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export class MockSessionService implements SessionService {
  private pickerCursor = 0;

  async getTargets(): Promise<TargetApp[]> {
    return MOCK_TARGETS;
  }

  async getCurrentSession(): Promise<SessionSnapshot> {
    const sessions = await db.sessions.orderBy('startedAt').reverse().toArray();
    const session = sessions[0] ?? null;
    if (!session) {
      return { session: null, actions: [], checkpoints: [] };
    }
    const [actions, checkpoints] = await Promise.all([
      db.actions.where('sessionId').equals(session.id).sortBy('step'),
      db.checkpoints.where('sessionId').equals(session.id).sortBy('createdAt'),
    ]);
    return {
      session,
      actions,
      checkpoints,
      stepVitals: session.stepVitals ?? [],
    };
  }

  async startSession(target: TargetApp, pageName?: string, _tabId?: number): Promise<SessionSnapshot> {
    await clearSessionDatabase();
    const now = Date.now();
    const normalizedPage = pageName?.trim() || undefined;
    const session: RecordingSession = {
      id: createId(),
      targetId: target.id,
      targetLabel: target.label,
      origin: target.origin,
      entryRoute: target.entryRoute,
      currentPageName: normalizedPage,
      pages: normalizedPage ? [normalizedPage] : [],
      status: 'recording',
      collector: 'Capturing',
      startedAt: now,
      stoppedAt: null,
      segments: [{ id: createId(), startedAt: now, endedAt: null }],
      gaps: [],
    };
    await db.sessions.put(session);
    return { session, actions: [], checkpoints: [] };
  }

  async setSessionPage(
    sessionId: string,
    pageName: string | null
  ): Promise<SessionSnapshot> {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      return this.getCurrentSession();
    }
    const normalized = pageName?.trim() || undefined;
    const existingPages = session.pages ?? [];
    const nextPages =
      normalized &&
      !existingPages.some((p) => p.toLowerCase() === normalized.toLowerCase())
        ? [...existingPages, normalized]
        : existingPages;
    const updated: RecordingSession = {
      ...session,
      currentPageName: normalized,
      pages: nextPages,
    };
    await db.sessions.put(updated);
    return this.getCurrentSession();
  }

  async pauseSession(sessionId: string): Promise<SessionSnapshot> {
    const session = await db.sessions.get(sessionId);
    if (!session || session.status !== 'recording') {
      return this.getCurrentSession();
    }
    const now = Date.now();
    const updated: RecordingSession = {
      ...session,
      status: 'paused',
      collector: 'Paused',
      segments: session.segments.map((seg) =>
        seg.endedAt === null ? { ...seg, endedAt: now } : seg
      ),
    };
    await db.sessions.put(updated);
    return this.getCurrentSession();
  }

  async resumeSession(sessionId: string): Promise<SessionSnapshot> {
    const session = await db.sessions.get(sessionId);
    if (!session || session.status !== 'paused') {
      return this.getCurrentSession();
    }
    const now = Date.now();
    const updated: RecordingSession = {
      ...session,
      status: 'recording',
      collector: 'Capturing',
      segments: [
        ...session.segments,
        { id: createId(), startedAt: now, endedAt: null },
      ],
    };
    await db.sessions.put(updated);
    return this.getCurrentSession();
  }

  async stopSession(sessionId: string): Promise<SessionSnapshot> {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      return this.getCurrentSession();
    }
    const now = Date.now();
    const [actions, checkpoints, storedEvents] = await Promise.all([
      db.actions.where('sessionId').equals(sessionId).sortBy('step'),
      db.checkpoints.where('sessionId').equals(sessionId).sortBy('createdAt'),
      db.vitalsEvents.where('sessionId').equals(sessionId).sortBy('timestamp'),
    ]);
    const vitalsConfig = session.vitalsConfig ?? DEFAULT_VITALS_CONFIG;
    const stepVitals =
      storedEvents.length > 0
        ? correlateStepsAndVitals(
            actions,
            storedEvents.map((e) => e.event),
            vitalsConfig
          )
        : (session.stepVitals ?? []);
    const updated: RecordingSession = {
      ...session,
      status: 'stopped',
      collector: 'Stopped',
      stoppedAt: now,
      segments: session.segments.map((seg) =>
        seg.endedAt === null ? { ...seg, endedAt: now } : seg
      ),
      stepVitals,
      vitalsConfig,
    };
    await db.sessions.put(updated);
    await saveSessionRunSnapshot({
      id: updated.id,
      targetId: updated.targetId,
      targetLabel: updated.targetLabel,
      origin: updated.origin,
      entryRoute: updated.entryRoute,
      startedAt: updated.startedAt,
      stoppedAt: updated.stoppedAt,
      session: updated,
      actions,
      checkpoints,
      stepVitals,
    });
    return this.getCurrentSession();
  }

  async resetSession(): Promise<void> {
    await clearSessionDatabase();
  }

  /** Remove one captured step (and its linked checkpoint) and renumber the rest. */
  async deleteAction(actionId: string): Promise<SessionSnapshot> {
    const target = await db.actions.get(actionId);
    if (!target) return this.getCurrentSession();
    await db.transaction('rw', db.sessions, db.actions, db.checkpoints, async () => {
      await db.actions.delete(actionId);
      if (target.kind === 'checkpoint') {
        const linked = await db.checkpoints
          .where('sessionId')
          .equals(target.sessionId)
          .filter((cp) => cp.createdAt === target.timestamp)
          .primaryKeys();
        await db.checkpoints.bulkDelete(linked);
      }
      await this.renumberSteps(target.sessionId, [actionId]);
    });
    return this.getCurrentSession();
  }

  /** Remove several steps (and the checkpoints behind checkpoint steps) and renumber the rest once. */
  async deleteActions(actionIds: string[]): Promise<SessionSnapshot> {
    const targets = (await db.actions.bulkGet(actionIds)).filter((a): a is ActionItem => !!a);
    if (!targets.length) return this.getCurrentSession();
    const sessionId = targets[0]!.sessionId;
    await db.transaction('rw', db.sessions, db.actions, db.checkpoints, async () => {
      await db.actions.bulkDelete(targets.map((a) => a.id));
      const stamps = new Set(targets.filter((a) => a.kind === 'checkpoint').map((a) => a.timestamp));
      if (stamps.size) {
        const linked = await db.checkpoints.where('sessionId').equals(sessionId).filter((cp) => stamps.has(cp.createdAt)).primaryKeys();
        await db.checkpoints.bulkDelete(linked);
      }
      await this.renumberSteps(sessionId, targets.map((a) => a.id));
    });
    return this.getCurrentSession();
  }

  /** Remove one checkpoint and the step it created. */
  async deleteCheckpoint(checkpointId: string): Promise<SessionSnapshot> {
    const target = await db.checkpoints.get(checkpointId);
    if (!target) return this.getCurrentSession();
    await db.transaction('rw', db.sessions, db.actions, db.checkpoints, async () => {
      await db.checkpoints.delete(checkpointId);
      const linked = await db.actions
        .where('sessionId')
        .equals(target.sessionId)
        .filter((a) => a.kind === 'checkpoint' && a.timestamp === target.createdAt)
        .primaryKeys();
      await db.actions.bulkDelete(linked);
      await this.renumberSteps(target.sessionId, linked);
    });
    return this.getCurrentSession();
  }

  private async renumberSteps(sessionId: string, removedActionIds: string[]): Promise<void> {
    const remaining = await db.actions.where('sessionId').equals(sessionId).sortBy('step');
    const stepByAction = new Map<string, number>();
    await Promise.all(
      remaining.map((action, index) => {
        stepByAction.set(action.id, index + 1);
        return action.step === index + 1 ? undefined : db.actions.update(action.id, { step: index + 1 });
      })
    );
    const session = await db.sessions.get(sessionId);
    if (session?.stepVitals) {
      const removed = new Set(removedActionIds);
      const stepVitals = session.stepVitals
        .filter((record) => !(record.actionId && removed.has(record.actionId)))
        .map((record) =>
          record.actionId && stepByAction.has(record.actionId)
            ? { ...record, stepOrder: stepByAction.get(record.actionId)! }
            : record
        );
      await db.sessions.update(sessionId, { stepVitals });
    }
  }

  async clearRunHistory(): Promise<void> {
    await clearSessionRunsHistory();
  }

  async getRunHistory(): Promise<RecordingRunSnapshot[]> {
    return listSessionRunSnapshots();
  }

  async getVitalsEvents(sessionId: string): Promise<VitalsEvent[]> {
    const rows = await db.vitalsEvents.where('sessionId').equals(sessionId).sortBy('timestamp');
    return rows.map((row) => row.event);
  }

  async updateVitalsSettleWindow(
    sessionId: string,
    settleWindowMs: number
  ): Promise<SessionSnapshot> {
    const clamped = Math.max(100, Math.min(5000, Math.round(settleWindowMs)));
    const session = await db.sessions.get(sessionId);
    if (!session) return this.getCurrentSession();

    const [actions, storedEvents] = await Promise.all([
      db.actions.where('sessionId').equals(sessionId).sortBy('step'),
      db.vitalsEvents.where('sessionId').equals(sessionId).sortBy('timestamp'),
    ]);
    const nextConfig = {
      ...(session.vitalsConfig ?? DEFAULT_VITALS_CONFIG),
      settleWindowMs: clamped,
    };
    const stepVitals =
      storedEvents.length > 0
        ? correlateStepsAndVitals(
            actions,
            storedEvents.map((e) => e.event),
            nextConfig
          )
        : (session.stepVitals ?? []).map((sv) => ({ ...sv, settleWindowMs: clamped }));

    await db.sessions.put({
      ...session,
      vitalsConfig: nextConfig,
      stepVitals,
    });
    return this.getCurrentSession();
  }

  async loadDemoSession(target: TargetApp = MOCK_TARGETS[0]!): Promise<SessionSnapshot> {
    await clearSessionDatabase();
    const now = Date.now();
    const sessionId = createId();
    const durationMs = (4 * 60 + 37) * 1000;
    const startedAt = now - durationMs;

    const gaps: CaptureGap[] = [
      {
        id: createId(),
        reason: 'iframe on /checkout not covered',
        route: '/checkout',
        timestamp: startedAt + 190_000,
      },
    ];

    const demoPages = ['Login page', 'Order page', 'Checkout page'];

    const makeSample = (
      name: CoreVitalName,
      value: number,
      navigationType: NavigationType,
      timestamp: number,
      targetSelector: string
    ): VitalSample => ({
      name,
      value,
      rating: rateMetric(name, value) ?? 'good',
      navigationType,
      timestamp,
      attribution: { target: targetSelector },
    });

    const buildDemoActions = (runSessionId: string, baseStart: number): ActionItem[] =>
      Array.from({ length: 14 }, (_, idx) => {
        const tpl = STREAM_TEMPLATES[idx % STREAM_TEMPLATES.length]!;
        const stepInCycle = idx % STREAM_TEMPLATES.length;
        const pageName =
          stepInCycle <= 2
            ? 'Login page'
            : stepInCycle <= 5
              ? 'Order page'
              : 'Checkout page';
        return {
          id: createId(),
          sessionId: runSessionId,
          step: idx + 1,
          kind: tpl.kind,
          elementType: tpl.elementType,
          label: tpl.label,
          pageName,
          timestamp: baseStart + Math.round(((idx + 1) / 15) * durationMs),
          selector: tpl.selector,
          inputValue: tpl.inputValue,
          durationMs: tpl.durationMs + idx * 4,
          result: tpl.result,
          verified: idx === 13 || Boolean(tpl.verified),
        };
      });

    const buildDemoVitals = (
      runActions: ActionItem[],
      scale: number
    ): { stepVitals: StepVitalsRecord[]; events: StoredVitalsEvent[] } => {
      const events: StoredVitalsEvent[] = [];
      const steps = runActions.map((action, idx) => {
        const isHard = idx === 0 || action.kind === 'navigation';
        const navType: NavigationType = isHard
          ? idx === 0
            ? 'navigate'
            : idx % 2 === 0
              ? 'navigate'
              : 'spa-soft'
          : 'spa-soft';
        const isSpa = navType === 'spa-soft';
        const path =
          action.pageName === 'Login page'
            ? '/login'
            : action.pageName === 'Order page'
              ? '/orders'
              : '/checkout';
        const pageUrl = `https://${target.origin}${path}`;

        const lcp = !isSpa
          ? makeSample('LCP', Math.round((1650 + idx * 140) * scale), navType, action.timestamp + 120, action.selector)
          : null;
        const fcp = !isSpa
          ? makeSample('FCP', Math.round((950 + idx * 75) * scale), navType, action.timestamp + 80, action.selector)
          : null;
        const ttfb = !isSpa
          ? makeSample('TTFB', Math.round((320 + idx * 30) * scale), navType, action.timestamp + 30, action.selector)
          : null;
        const inp = makeSample(
          'INP',
          Math.round((95 + (idx % 5) * 48) * scale),
          navType,
          action.timestamp + 150,
          action.selector
        );
        const cls = makeSample(
          'CLS',
          Number(((0.02 + (idx % 4) * 0.03) * scale).toFixed(3)),
          navType,
          action.timestamp + 200,
          action.selector
        );

        const samples = [lcp, fcp, ttfb, inp, cls].filter((s): s is VitalSample => Boolean(s));
        for (const sample of samples) {
          events.push({
            id: createId(),
            sessionId: action.sessionId,
            timestamp: sample.timestamp,
            event: {
              sessionId: action.sessionId,
              documentId: `doc-${isSpa ? 'spa' : idx}`,
              url: pageUrl,
              navigationType: navType,
              metric: sample,
              timestamp: sample.timestamp,
            },
          });
        }

        const worst = samples.reduce<VitalSample['rating'] | null>((acc, s) => {
          if (!acc) return s.rating;
          if (s.rating === 'poor' || acc === 'poor') return 'poor';
          if (s.rating === 'needs-improvement' || acc === 'needs-improvement') {
            return 'needs-improvement';
          }
          return 'good';
        }, null);

        return {
          stepId: `demo-step-${action.step}`,
          stepOrder: action.step,
          stepLabel: action.label,
          actionId: action.id,
          pageUrl,
          pagePathname: path,
          navigationType: navType,
          settleWindowMs: DEFAULT_VITALS_CONFIG.settleWindowMs,
          lcp,
          inp,
          cls,
          fcp,
          ttfb,
          longTasks:
            idx % 3 === 0
              ? { count: 1, totalDurationMs: Math.round(68 * scale), maxDurationMs: Math.round(68 * scale) }
              : { count: 0, totalDurationMs: 0, maxDurationMs: 0 },
          overallRating: worst,
          capturedAt: action.timestamp,
        };
      });
      return { stepVitals: steps, events };
    };

    const actions = buildDemoActions(sessionId, startedAt);
    const { stepVitals, events } = buildDemoVitals(actions, 1);

    const session: RecordingSession = {
      id: sessionId,
      targetId: target.id,
      targetLabel: target.label,
      origin: target.origin,
      entryRoute: target.entryRoute,
      currentPageName: 'Checkout page',
      pages: demoPages,
      status: 'stopped',
      collector: 'Stopped',
      startedAt,
      stoppedAt: now,
      segments: [{ id: createId(), startedAt, endedAt: now }],
      gaps,
      stepVitals,
      vitalsConfig: DEFAULT_VITALS_CONFIG,
    };

    const checkpoints: CheckpointItem[] = [
      {
        id: createId(),
        sessionId,
        kind: 'visible',
        pageName: 'Order page',
        selector: '[data-testid="report-title"]',
        expectedValue: 'Monthly Orders Summary',
        actualValue: 'Visible in viewport',
        status: 'pass',
        createdAt: startedAt + 120_000,
      },
      {
        id: createId(),
        sessionId,
        kind: 'url_matches',
        pageName: 'Order page',
        selector: 'window.location.pathname',
        expectedValue: '/orders/pending',
        actualValue: '/orders/pending',
        status: 'pass',
        createdAt: startedAt + 210_000,
      },
    ];

    // Also seed a slightly faster baseline run in sessionRuns if none exists yet
    const existingRuns = await listSessionRunSnapshots();
    if (existingRuns.length === 0) {
      const baseSessionId = createId();
      const baseStart = startedAt - 3600_000;
      const baseActions = buildDemoActions(baseSessionId, baseStart);
      const baseDemo = buildDemoVitals(baseActions, 0.85);
      const baseSession: RecordingSession = {
        ...session,
        id: baseSessionId,
        startedAt: baseStart,
        stoppedAt: baseStart + durationMs,
        segments: [{ id: createId(), startedAt: baseStart, endedAt: baseStart + durationMs }],
        stepVitals: baseDemo.stepVitals,
      };
      await saveSessionRunSnapshot({
        id: baseSessionId,
        targetId: baseSession.targetId,
        targetLabel: baseSession.targetLabel,
        origin: baseSession.origin,
        entryRoute: baseSession.entryRoute,
        startedAt: baseSession.startedAt,
        stoppedAt: baseSession.stoppedAt,
        session: baseSession,
        actions: baseActions,
        checkpoints: [],
        stepVitals: baseDemo.stepVitals,
      });
    }

    await saveSessionRunSnapshot({
      id: session.id,
      targetId: session.targetId,
      targetLabel: session.targetLabel,
      origin: session.origin,
      entryRoute: session.entryRoute,
      startedAt: session.startedAt,
      stoppedAt: session.stoppedAt,
      session,
      actions,
      checkpoints,
      stepVitals,
    });

    await db.transaction(
      'rw',
      db.sessions,
      db.actions,
      db.checkpoints,
      db.vitalsEvents,
      async () => {
        await db.sessions.put(session);
        await db.actions.bulkPut(actions);
        await db.checkpoints.bulkPut(checkpoints);
        await db.vitalsEvents.bulkPut(events);
      }
    );

    return { session, actions, checkpoints, stepVitals };
  }

  async pickElement(target?: TargetApp): Promise<PickedElement> {
    const picked = PICKED_ELEMENTS[this.pickerCursor % PICKED_ELEMENTS.length]!;
    this.pickerCursor += 1;
    return {
      ...picked,
      currentUrl: target?.entryRoute ?? picked.currentUrl,
    };
  }

  /** A deterministic table for demos and tests. */
  async pickTable(): Promise<PickedTable> {
    return {
      selector: '[data-testid="invoices-table"]',
      source: 'native',
      columns: [
        { name: 'Invoice', index: 0 },
        { name: 'Customer', index: 1 },
        { name: 'Status', index: 2 },
      ],
      samples: [
        ['INV-001', 'Acme', 'Paid'],
        ['INV-002', 'Globex', 'Open'],
        ['INV-003', 'Initech', 'Paid'],
      ],
      clicked: { row: 0, col: 0 },
      partial: { virtualized: false, paginated: false },
      locale: 'en-US',
      warnings: [],
    };
  }

  async addCheckpoint(input: NewCheckpointInput): Promise<CheckpointItem> {
    const session = await db.sessions.get(input.sessionId);
    const resolvedPage = input.pageName?.trim() || session?.currentPageName;
    const expected = input.expectedValue.trim();
    // A PDF the tester chose is read for real, as in the live service; without a file the demo check passes.
    const pdfResult = input.kind === 'pdf' && input.pdf && input.pdfFile ? await checkPdfNow(input.pdf, { file: input.pdfFile }) : undefined;
    const shouldFail =
      pdfResult?.status === 'fail' ||
      expected.toLowerCase().includes('fail') ||
      expected.toLowerCase().includes('missing') ||
      expected.toLowerCase().includes('non_existent');

    const actualValue =
      pdfResult
        ? pdfResult.message
        : input.kind === 'pdf'
          ? shouldFail ? 'not found' : 'found'
        : input.kind === 'url_matches'
        ? shouldFail
          ? '/orders (mismatch)'
          : expected || '/orders'
        : input.kind === 'text_equals' || input.kind === 'text_contains'
          ? shouldFail
            ? 'Found "Pending Review"'
            : expected || 'Matched'
          : input.kind === 'enabled'
            ? shouldFail
              ? 'Element disabled'
              : 'Element enabled'
            : input.kind === 'hidden'
              ? shouldFail
                ? 'Element visible'
                : 'Element hidden'
              : shouldFail
                ? 'Element hidden'
                : 'Element visible';

    const checkpoint: CheckpointItem = {
      id: createId(),
      sessionId: input.sessionId,
      kind: input.kind,
      pageName: resolvedPage,
      selector: input.selector || '[data-testid="target-element"]',
      locator: input.locator,
      sourceTabId: input.sourceTabId,
      sourceFrameId: input.sourceFrameId,
      expectedValue: expected || CHECKPOINT_KIND_LABELS[input.kind],
      actualValue,
      ...(input.table ? { table: input.table } : {}),
      ...(input.pdf ? { pdf: input.pdf } : {}),
      ...(input.kind === 'hidden' ? { requireExists: input.requireExists !== false } : {}),
      status: shouldFail ? 'fail' : 'pass',
      createdAt: Date.now(),
    };

    const actionCount = await db.actions
      .where('sessionId')
      .equals(input.sessionId)
      .count();

    const checkpointAction: ActionItem = {
      id: createId(),
      sessionId: input.sessionId,
      step: actionCount + 1,
      kind: 'checkpoint',
      label: `${CHECKPOINT_KIND_LABELS[input.kind]}: ${checkpoint.expectedValue}`,
      pageName: resolvedPage,
      timestamp: checkpoint.createdAt,
      selector: checkpoint.selector,
      durationMs: 38,
      result: checkpoint.status === 'pass' ? 'Passed' : 'Failed',
      verified: checkpoint.status === 'pass',
    };

    await db.transaction('rw', db.checkpoints, db.actions, async () => {
      await db.checkpoints.put(checkpoint);
      await db.actions.put(checkpointAction);
    });

    return checkpoint;
  }

  subscribeActions(
    _sessionId: string,
    _onUpdate: (update: MockStreamUpdate) => void
  ): () => void {
    // Only real captured interactions (or explicit "Load demo session") populate actions.
    return () => {};
  }
}

export const mockSessionService = new MockSessionService();
