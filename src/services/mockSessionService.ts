import { clearSessionDatabase, db } from '../storage/db';
import type {
  ActionItem,
  ActionKind,
  CaptureGap,
  CheckpointItem,
  MockStreamUpdate,
  NewCheckpointInput,
  PickedElement,
  RecordingSession,
  SessionSnapshot,
  TargetApp,
} from '../types/session';
import type { SessionService } from './sessionService';

export const MOCK_TARGETS: TargetApp[] = [
  {
    id: 'orders-staging',
    label: 'Orders · Staging',
    origin: 'staging.example.com',
    entryRoute: '/orders',
  },
  {
    id: 'checkout-acme',
    label: 'Checkout · Acme App',
    origin: 'app.acme.io',
    entryRoute: '/login',
  },
  {
    id: 'portal-local',
    label: 'Portal · Localhost',
    origin: 'localhost:4173',
    entryRoute: '/dashboard',
  },
];

interface SeedTemplate {
  kind: ActionKind;
  label: string;
  selector: string;
  durationMs: number;
  result: string;
  verified?: boolean;
}

const STREAM_TEMPLATES: SeedTemplate[] = [
  {
    kind: 'click',
    label: 'Sign in button',
    selector: '[data-testid="sign-in-btn"]',
    durationMs: 120,
    result: 'Click → dialog 120 ms',
    verified: true,
  },
  {
    kind: 'input',
    label: 'Email field',
    selector: 'input[name="email"]',
    durationMs: 84,
    result: 'Masked value → PARAM_1',
  },
  {
    kind: 'navigation',
    label: 'Navigate to /dashboard',
    selector: 'a[href="/dashboard"]',
    durationMs: 210,
    result: 'Route changed → /dashboard',
    verified: true,
  },
  {
    kind: 'click',
    label: 'Filter pending orders',
    selector: '[data-testid="filter-pending"]',
    durationMs: 95,
    result: 'Updated 12 table rows',
  },
  {
    kind: 'click',
    label: 'Create report',
    selector: 'button.create-report-cta',
    durationMs: 148,
    result: 'Click → modal opened 148 ms',
    verified: true,
  },
  {
    kind: 'input',
    label: 'Order reference',
    selector: '#order-filter',
    durationMs: 62,
    result: 'Masked value → PARAM_2',
  },
  {
    kind: 'navigation',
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
    return { session, actions, checkpoints };
  }

  async startSession(target: TargetApp): Promise<SessionSnapshot> {
    await clearSessionDatabase();
    const now = Date.now();
    const session: RecordingSession = {
      id: createId(),
      targetId: target.id,
      targetLabel: target.label,
      origin: target.origin,
      entryRoute: target.entryRoute,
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
    const updated: RecordingSession = {
      ...session,
      status: 'stopped',
      collector: 'Stopped',
      stoppedAt: now,
      segments: session.segments.map((seg) =>
        seg.endedAt === null ? { ...seg, endedAt: now } : seg
      ),
    };
    await db.sessions.put(updated);
    return this.getCurrentSession();
  }

  async resetSession(): Promise<void> {
    await clearSessionDatabase();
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

    const session: RecordingSession = {
      id: sessionId,
      targetId: target.id,
      targetLabel: target.label,
      origin: target.origin,
      entryRoute: target.entryRoute,
      status: 'stopped',
      collector: 'Stopped',
      startedAt,
      stoppedAt: now,
      segments: [{ id: createId(), startedAt, endedAt: now }],
      gaps,
    };

    const actions: ActionItem[] = Array.from({ length: 14 }, (_, idx) => {
      const tpl = STREAM_TEMPLATES[idx % STREAM_TEMPLATES.length]!;
      return {
        id: createId(),
        sessionId,
        step: idx + 1,
        kind: tpl.kind,
        label: tpl.label,
        timestamp: startedAt + Math.round(((idx + 1) / 15) * durationMs),
        selector: tpl.selector,
        durationMs: tpl.durationMs + idx * 4,
        result: tpl.result,
        verified: idx === 13 || Boolean(tpl.verified),
      };
    });

    const checkpoints: CheckpointItem[] = [
      {
        id: createId(),
        sessionId,
        kind: 'visible',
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
        selector: 'window.location.pathname',
        expectedValue: '/orders/pending',
        actualValue: '/orders/pending',
        status: 'pass',
        createdAt: startedAt + 210_000,
      },
    ];

    await db.transaction('rw', db.sessions, db.actions, db.checkpoints, async () => {
      await db.sessions.put(session);
      await db.actions.bulkPut(actions);
      await db.checkpoints.bulkPut(checkpoints);
    });

    return { session, actions, checkpoints };
  }

  async pickElement(target?: TargetApp): Promise<PickedElement> {
    const picked = PICKED_ELEMENTS[this.pickerCursor % PICKED_ELEMENTS.length]!;
    this.pickerCursor += 1;
    return {
      ...picked,
      currentUrl: target?.entryRoute ?? picked.currentUrl,
    };
  }

  async addCheckpoint(input: NewCheckpointInput): Promise<CheckpointItem> {
    const expected = input.expectedValue.trim();
    const shouldFail =
      expected.toLowerCase().includes('fail') ||
      expected.toLowerCase().includes('missing') ||
      expected.toLowerCase().includes('non_existent');

    const actualValue =
      input.kind === 'url_matches'
        ? shouldFail
          ? '/orders (mismatch)'
          : expected || '/orders'
        : input.kind === 'text_equals'
          ? shouldFail
            ? 'Found "Pending Review"'
            : expected || 'Matched'
          : shouldFail
            ? 'Element hidden'
            : 'Element visible';

    const checkpoint: CheckpointItem = {
      id: createId(),
      sessionId: input.sessionId,
      kind: input.kind,
      selector: input.selector || '[data-testid="target-element"]',
      expectedValue: expected || 'Visible',
      actualValue,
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
      label: `${input.kind === 'url_matches' ? 'URL matches' : input.kind === 'text_equals' ? 'Text equals' : 'Visible'}: ${checkpoint.expectedValue}`,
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
    sessionId: string,
    onUpdate: (update: MockStreamUpdate) => void
  ): () => void {
    let cancelled = false;
    let tick = 0;

    const emitNext = async () => {
      if (cancelled) return;
      const session = await db.sessions.get(sessionId);
      if (!session || session.status !== 'recording') return;

      const existingCount = await db.actions
        .where('sessionId')
        .equals(sessionId)
        .count();

      const tpl = STREAM_TEMPLATES[(existingCount + tick) % STREAM_TEMPLATES.length]!;
      tick += 1;

      const action: ActionItem = {
        id: createId(),
        sessionId,
        step: existingCount + 1,
        kind: tpl.kind,
        label: tpl.label,
        timestamp: Date.now(),
        selector: tpl.selector,
        durationMs: tpl.durationMs,
        result: tpl.result,
        verified: tpl.verified,
      };
      await db.actions.put(action);

      let gap: CaptureGap | undefined;
      if (existingCount === 3 && session.gaps.length === 0) {
        gap = {
          id: createId(),
          reason: 'iframe on /checkout not covered',
          route: '/checkout',
          timestamp: Date.now(),
        };
        await db.sessions.put({
          ...session,
          gaps: [...session.gaps, gap],
        });
      }

      if (!cancelled) {
        onUpdate({ action, gap });
      }
    };

    const initialTimer = setTimeout(() => {
      void emitNext();
    }, 900);

    const interval = setInterval(() => {
      void emitNext();
    }, 2600);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }
}

export const mockSessionService = new MockSessionService();
