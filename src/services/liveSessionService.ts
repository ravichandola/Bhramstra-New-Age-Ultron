import { checkPdfNow } from '../pdf/read';
import { CHECKPOINT_KIND_LABELS } from '../shared/checkpointKinds';
import type { LocatorPlan } from '../locators/types';
import { ExtensionCollectorInjector } from '../collector/extensionInjector';
import { correlateStepsAndVitals } from '../collector/stepVitalsWindow';
import { buildVitalsCollectorScript } from '../collector/vitalsCollector';
import { DEFAULT_VITALS_CONFIG } from '../features/metrics/webVitalsThresholds';
import type { VitalsEvent } from '../features/metrics/webVitalsTypes';
import { formatNavigationRoute, getOrigin, isSupportedPageUrl } from '../shared/sanitize';
import { clearSessionDatabase, db } from '../storage/db';
import type {
  ActionItem,
  ActionOutcome,
  ActionPageEvent,
  CaptureGap,
  CheckpointItem,
  MockStreamUpdate,
  NewCheckpointInput,
  PickedElement,
  PickedTable,
  RecordingSession,
  SessionSnapshot,
  StoredVitalsEvent,
  TargetApp,
} from '../types/session';
import { LOST_EVENTS_KEY, lostStepsReason } from '../shared/lostEvents';
import { autoPauseReason, canonicalTabId, hasNoSessionTab, pauseIfTabsGone, type PauseReason } from '../shared/sessionTabs';
import { MockSessionService } from './mockSessionService';

const LIVE_CAPTURE_KEY = 'bhramastra:liveCapture';
const PENDING_EVENTS_KEY = 'bhramastra:pendingLiveEvents';

interface PendingLiveAction {
  kind: 'action';
  payload: {
    id: string;
    recordingId: string;
    kind: ActionItem['kind'];
    elementType?: string;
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
    dropTarget?: ActionItem['dropTarget'];
    gesture?: ActionItem['gesture'];
    position?: ActionItem['position'];
    inferred?: ActionItem['inferred'];
    scrollReveal?: ActionItem['scrollReveal'];
    pageOrigin?: string;
    pageFlow?: ActionItem['pageFlow'];
  };
}

interface PendingLiveGap {
  kind: 'gap';
  recordingId: string;
  reason: string;
  route: string;
  timestamp: number;
  /** Set when the gap says the user stopped recording on this origin. */
  stoppedOrigin?: string;
}

interface PendingLiveVitals {
  kind: 'vitals';
  recordingId: string;
  event: VitalsEvent;
}

interface PendingLiveExternal {
  kind: 'external';
  recordingId: string;
  origin: string;
  timestamp: number;
  frame?: boolean;
  /** Set when the recording follows this origin, so its steps are recorded. */
  followed?: 'sign-in' | 'payment' | 'site';
}

interface PendingLiveOutcome {
  kind: 'outcome';
  recordingId: string;
  actionId: string;
  outcome: ActionOutcome;
}

interface PendingLiveActionEvent {
  kind: 'actionEvent';
  recordingId: string;
  actionId: string;
  event: ActionPageEvent;
}

type PendingLiveEvent =
  | PendingLiveActionEvent
  | PendingLiveAction
  | PendingLiveGap
  | PendingLiveVitals
  | PendingLiveExternal
  | PendingLiveOutcome;

/**
 * The recording tab's size and the browser's language and time zone. The panel runs in the same browser, so
 * its language and time zone are the tab's. Layout (responsive menus), number and date formats depend on them.
 */
export function recordedBrowserContext(tab: Pick<chrome.tabs.Tab, 'width' | 'height'>): RecordingSession['browserContext'] {
  const viewport = tab.width && tab.height ? { width: tab.width, height: tab.height } : undefined;
  let timezoneId: string | undefined;
  try {
    timezoneId = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    timezoneId = undefined;
  }
  const locale = typeof navigator !== 'undefined' ? navigator.language || undefined : undefined;
  return { ...(viewport ? { viewport } : {}), ...(locale ? { locale } : {}), ...(timezoneId ? { timezoneId } : {}) };
}

/** A step's record with a native dialog or permission request added. Bounded, so a page that loops on alert() cannot grow it. */
export function withPageEvent(action: ActionItem, event: ActionPageEvent): ActionItem {
  if (event.kind === 'dialog') {
    if ((action.dialogs?.length ?? 0) >= 5) return action;
    return { ...action, dialogs: [...(action.dialogs ?? []), event.dialog] };
  }
  if (action.permissions?.includes(event.permission)) return action;
  return { ...action, permissions: [...(action.permissions ?? []), event.permission] };
}

/** A navigation off the app within this window is blamed on the step just before it. */
const EXTERNAL_ATTRIBUTION_WINDOW_MS = 10_000;

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isLiveChromeExtensionRuntime(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.tabs?.query) &&
    Boolean(chrome.scripting?.executeScript) &&
    Boolean(chrome.runtime?.sendMessage)
  );
}

async function resolveTargetTab(pinnedTabId?: number): Promise<chrome.tabs.Tab> {
  if (pinnedTabId !== undefined) {
    const pinned = await chrome.tabs.get(pinnedTabId);
    if (pinned.id && isSupportedPageUrl(pinned.url)) return pinned;
    throw new Error('The test window is not on an http or https page.');
  }
  const activeInCurrent = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  const candidate = activeInCurrent[0];
  if (candidate?.id && isSupportedPageUrl(candidate.url)) {
    return candidate;
  }

  const allInCurrent = await chrome.tabs.query({ currentWindow: true });
  const supported = allInCurrent.find((t) => t.id && isSupportedPageUrl(t.url));
  if (supported?.id) {
    return supported;
  }

  throw new Error(
    'Open an http or https webpage tab before starting recording.'
  );
}

async function getBoundTabId(): Promise<number | null> {
  try {
    const res = await chrome.storage.local.get(LIVE_CAPTURE_KEY);
    const binding = res[LIVE_CAPTURE_KEY] as { tabId?: number } | undefined;
    if (typeof binding?.tabId === 'number') {
      return binding.tabId;
    }
  } catch {
    // Ignore storage read failure
  }
  return null;
}

/** Ids of every frame in the tab, so outcomes held by iframes are flushed too. */
async function listFrameIds(tabId: number): Promise<number[]> {
  try {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    const ids = (frames ?? []).map((f) => f.frameId);
    return ids.length > 0 ? ids : [0];
  } catch {
    return [0];
  }
}

/**
 * Ask every frame to report outcomes it is still waiting on, so Pause/Stop never drops the last
 * step's result. A plain tab message reaches all frames but only the first reply is awaited, so each
 * frame is asked on its own and all replies are waited for.
 */
async function flushPageOutcomes(): Promise<void> {
  const tabId = await getBoundTabId();
  if (tabId === null) return;
  const frameIds = await listFrameIds(tabId);
  await Promise.race([
    Promise.allSettled(
      frameIds.map((frameId) =>
        chrome.tabs.sendMessage(tabId, { type: 'BHRAMASTRA_FLUSH_OUTCOMES' }, { frameId })
      )
    ),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

export class LiveSessionService extends MockSessionService {
  private drainLock: Promise<void> = Promise.resolve();

  private async drainPendingEvents(
    expectedSessionId?: string,
    onUpdate?: (update: MockStreamUpdate) => void
  ): Promise<void> {
    this.drainLock = this.drainLock
      .then(async () => {
        // The background owns the list, so taking events is one atomic step there. Reading and clearing it from
        // here let an event that arrived in between be erased, which dropped most of a fast agent's clicks.
        const reply = (await chrome.runtime
          .sendMessage({ type: 'BHRAMASTRA_TAKE_PENDING' })
          .catch(() => null)) as { events?: PendingLiveEvent[]; lostEvents?: number } | null;
        const queue = Array.isArray(reply?.events) ? reply.events : [];
        const lost = typeof reply?.lostEvents === 'number' && reply.lostEvents > 0 ? reply.lostEvents : 0;
        if (queue.length === 0 && lost === 0) return;

        const sessions = await db.sessions.orderBy('startedAt').reverse().toArray();
        const session = expectedSessionId
          ? await db.sessions.get(expectedSessionId)
          : sessions[0];
        if (!session) return;

        let currentCount = await db.actions
          .where('sessionId')
          .equals(session.id)
          .count();
        let lostToAcknowledge = 0;
        let nextGaps = [...session.gaps];
        let gapsChanged = false;
        let vitalsChanged = false;

        for (const item of queue) {
          if (item.kind === 'action') {
            if (item.payload.recordingId !== session.id) continue;
            const exists = await db.actions.get(item.payload.id);
            if (exists) continue;

            // A double-click arrives as click + double-click on the same element; keep one step.
            let replaced: ActionItem | undefined;
            if (/^Double-click\b/.test(item.payload.label) && currentCount > 0) {
              const prev = await db.actions
                .where('sessionId')
                .equals(session.id)
                .and((a) => a.step === currentCount)
                .first();
              if (
                prev &&
                prev.kind === 'click' &&
                !/^Double-click\b/.test(prev.label) &&
                prev.selector === item.payload.selector &&
                prev.sourceTabId === item.payload.sourceTabId &&
                item.payload.timestamp - prev.timestamp < 1000
              ) {
                replaced = prev;
                await db.actions.delete(prev.id);
                currentCount -= 1;
              }
            }
            currentCount += 1;
            const action: ActionItem = {
              id: item.payload.id,
              sessionId: session.id,
              step: currentCount,
              kind: item.payload.kind,
              elementType: item.payload.elementType,
              label: item.payload.label,
              pageName: session.currentPageName,
              frameLabel: item.payload.frameLabel,
              frameSelector: item.payload.frameSelector,
              timestamp: item.payload.timestamp,
              selector: item.payload.selector,
              locator: item.payload.locator,
              sourceTabId: item.payload.sourceTabId,
              sourceFrameId: item.payload.sourceFrameId,
              inputValue: item.payload.inputValue,
              durationMs: item.payload.durationMs,
              result: item.payload.result,
              ...(item.payload.externalOrigin ? { externalOrigin: item.payload.externalOrigin } : {}),
              ...(item.payload.dropTarget ? { dropTarget: item.payload.dropTarget } : {}),
              ...(item.payload.gesture ? { gesture: item.payload.gesture } : {}),
              ...(item.payload.position ? { position: item.payload.position } : {}),
              ...(item.payload.inferred ? { inferred: item.payload.inferred } : {}),
              ...(item.payload.scrollReveal ? { scrollReveal: item.payload.scrollReveal } : {}),
              ...(item.payload.pageOrigin ? { pageOrigin: item.payload.pageOrigin } : {}),
              ...(item.payload.pageFlow ? { pageFlow: item.payload.pageFlow } : {}),
            };
            await db.actions.put(action);
            vitalsChanged = true;
            onUpdate?.({ action, replacesActionId: replaced?.id });
          } else if (item.kind === 'external') {
            if (item.recordingId !== session.id) continue;
            const embedded = item.frame === true;
            // A site the recording follows: its steps are recorded, so this is a note, not a warning, and nothing caused it.
            const followed = item.followed === 'site';
            // Always tell the user, once per origin and kind, so they are never left guessing.
            if (!nextGaps.some((g) => g.externalOrigin === item.origin && Boolean(g.embedded) === embedded && Boolean(g.followed) === followed)) {
              const gap: CaptureGap = {
                id: createId(),
                reason: followed
                  ? `Also recording on ${item.origin} (another site than the app). Its steps replay there.`
                  : embedded
                  ? `Embedded frame from ${item.origin} (outside the app). Steps inside it are recorded, but replaying them depends on that third-party page.`
                  : `Left the app for ${item.origin}. Recording does not continue there: steps on that site are NOT captured. Return to the app to keep recording.`,
                route: item.origin,
                timestamp: item.timestamp,
                externalOrigin: item.origin,
                embedded,
                ...(followed ? { followed: true } : {}),
              };
              nextGaps = [...nextGaps, gap];
              gapsChanged = true;
              onUpdate?.({ gap });
            }
            // The navigation step the recorder queues next is the record of the move; nothing is added for it here.
            if (followed) continue;
            const last = currentCount > 0
              ? await db.actions
                  .where('sessionId')
                  .equals(session.id)
                  .and((a) => a.step === currentCount)
                  .first()
              : undefined;
            const causedByLast =
              !!last &&
              last.kind !== 'checkpoint' &&
              item.timestamp - last.timestamp >= 0 &&
              item.timestamp - last.timestamp < EXTERNAL_ATTRIBUTION_WINDOW_MS;
            if (last && causedByLast) {
              if (last.externalOrigin) continue;
              const updated: ActionItem = {
                ...last,
                externalOrigin: item.origin,
                ...(embedded ? { externalEmbedded: true } : {}),
              };
              await db.actions.put(updated);
              onUpdate?.({ action: updated, replacesActionId: last.id });
            } else if (!embedded) {
              // Typed URL, bookmark, etc.: no step caused it, so record the departure itself.
              currentCount += 1;
              const action: ActionItem = {
                id: createId(),
                sessionId: session.id,
                step: currentCount,
                kind: 'navigation',
                elementType: 'navigation',
                label: `Leave app for ${item.origin}`,
                pageName: session.currentPageName,
                selector: 'window.location.origin',
                timestamp: item.timestamp,
                durationMs: 0,
                result: `Left the app (${item.origin})`,
                externalOrigin: item.origin,
              };
              await db.actions.put(action);
              onUpdate?.({ action });
            }
          } else if (item.kind === 'outcome') {
            if (item.recordingId !== session.id) continue;
            const target = await db.actions.get(item.actionId);
            if (!target) continue;
            const updated: ActionItem = { ...target, outcome: item.outcome };
            await db.actions.put(updated);
            onUpdate?.({ action: updated, replacesActionId: target.id });
          } else if (item.kind === 'actionEvent') {
            if (item.recordingId !== session.id) continue;
            const target = await db.actions.get(item.actionId);
            if (!target) continue;
            const updated = withPageEvent(target, item.event);
            if (updated === target) continue;
            await db.actions.put(updated);
            onUpdate?.({ action: updated, replacesActionId: target.id });
          } else if (item.kind === 'gap') {
            if (item.recordingId !== session.id) continue;
            const gap: CaptureGap = {
              id: createId(),
              reason: item.reason,
              route: item.route,
              timestamp: item.timestamp,
              ...(item.stoppedOrigin ? { stoppedOrigin: item.stoppedOrigin } : {}),
            };
            nextGaps = [...nextGaps, gap];
            gapsChanged = true;
            onUpdate?.({ gap });
          } else if (item.kind === 'vitals') {
            if (item.recordingId !== session.id) continue;
            const stored: StoredVitalsEvent = {
              id: createId(),
              sessionId: session.id,
              timestamp: item.event.timestamp,
              event: item.event,
            };
            await db.vitalsEvents.put(stored);
            vitalsChanged = true;
          }
        }

        if (lost > 0) {
          // Steps the background could not save: say so in the recording, so the gap is never silent.
          const gap: CaptureGap = { id: createId(), reason: lostStepsReason(lost), route: session.entryRoute, timestamp: Date.now() };
          nextGaps = [...nextGaps, gap];
          gapsChanged = true;
          onUpdate?.({ gap });
          lostToAcknowledge = lost;
        }

        let updatedSession = gapsChanged ? { ...session, gaps: nextGaps } : session;
        if (vitalsChanged) {
          const [allActions, allVitals] = await Promise.all([
            db.actions.where('sessionId').equals(session.id).sortBy('step'),
            db.vitalsEvents.where('sessionId').equals(session.id).sortBy('timestamp'),
          ]);
          const stepVitals = correlateStepsAndVitals(
            allActions,
            allVitals.map((row) => row.event),
            session.vitalsConfig ?? DEFAULT_VITALS_CONFIG
          );
          updatedSession = { ...updatedSession, stepVitals };
          onUpdate?.({ stepVitals });
        }

        if (gapsChanged || vitalsChanged) {
          await db.sessions.put(updatedSession);
        }
        // The gap is saved: the background may forget those steps and clear its badge.
        if (lostToAcknowledge > 0) await chrome.runtime.sendMessage({ type: 'BHRAMASTRA_ACK_LOST', count: lostToAcknowledge }).catch(() => undefined);
      })
      .catch(() => {});
    return this.drainLock;
  }

  override async getCurrentSession(): Promise<SessionSnapshot> {
    await this.drainPendingEvents();
    return super.getCurrentSession();
  }

  override async setSessionPage(
    sessionId: string,
    pageName: string | null
  ): Promise<SessionSnapshot> {
    await this.drainPendingEvents(sessionId);
    return super.setSessionPage(sessionId, pageName);
  }

  async getCaptureTabId(): Promise<number | undefined> {
    const stored = (await chrome.storage.local.get(LIVE_CAPTURE_KEY))[LIVE_CAPTURE_KEY] as { tabId?: unknown } | undefined;
    return typeof stored?.tabId === 'number' ? stored.tabId : undefined;
  }

  override async startSession(
    target: TargetApp,
    pageName?: string,
    pinnedTabId?: number,
    continuesFrom?: RecordingSession['continuesFrom']
  ): Promise<SessionSnapshot> {
    const tab = await resolveTargetTab(pinnedTabId);
    const tabId = tab.id!;
    const tabUrl = tab.url!;
    const allowedOrigin = getOrigin(tabUrl);
    if (!allowedOrigin) {
      throw new Error('Could not determine origin for active tab.');
    }

    await clearSessionDatabase();
    const now = Date.now();
    const normalizedPage = pageName?.trim() || undefined;
    const session: RecordingSession = {
      id: createId(),
      targetId: target.id,
      targetLabel: target.label,
      origin: new URL(tabUrl).host,
      baseUrl: allowedOrigin,
      entryRoute: formatNavigationRoute(tabUrl),
      currentPageName: normalizedPage,
      pages: normalizedPage ? [normalizedPage] : [],
      ...(continuesFrom ? { continuesFrom } : {}),
      status: 'recording',
      collector: 'Capturing',
      startedAt: now,
      stoppedAt: null,
      segments: [{ id: createId(), startedAt: now, endedAt: null }],
      gaps: [],
      stepVitals: [],
      vitalsConfig: DEFAULT_VITALS_CONFIG,
      browserContext: recordedBrowserContext(tab),
    };
    await db.sessions.put(session);

    const injector = new ExtensionCollectorInjector({ tabId });
    await injector.injectBeforeLoad(buildVitalsCollectorScript()).catch(() => {});

    await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_START_CAPTURE',
      recordingId: session.id,
      tabId,
      allowedOrigin,
      entryRoute: session.entryRoute,
    });

    return { session, actions: [], checkpoints: [], stepVitals: [] };
  }

  override async pauseSession(sessionId: string): Promise<SessionSnapshot> {
    await flushPageOutcomes();
    await this.drainPendingEvents(sessionId);
    await chrome.runtime
      .sendMessage({
        type: 'BHRAMASTRA_SET_CAPTURE_STATUS',
        recordingId: sessionId,
        status: 'paused',
      })
      .catch(() => {});
    return super.pauseSession(sessionId);
  }

  override async resumeSession(sessionId: string): Promise<SessionSnapshot> {
    await this.bindTabIfNoneLeft(sessionId);
    await chrome.runtime
      .sendMessage({
        type: 'BHRAMASTRA_SET_CAPTURE_STATUS',
        recordingId: sessionId,
        status: 'recording',
      })
      .catch(() => {});
    return super.resumeSession(sessionId);
  }

  /** The stored binding of this recording, if there is one. */
  private async storedBinding(sessionId: string): Promise<{ sessionTabIds?: number[]; replacedTabs?: Record<number, number>; pausedReason?: string; status?: string } | undefined> {
    const stored = (await chrome.storage.local.get(LIVE_CAPTURE_KEY))[LIVE_CAPTURE_KEY] as
      | { recordingId?: string; sessionTabIds?: number[]; replacedTabs?: Record<number, number>; pausedReason?: string; status?: string }
      | undefined;
    return stored?.recordingId === sessionId ? stored : undefined;
  }

  /** Tabs Resume bound after the recorded one closed, with the recorded tab each stands in for. */
  private async replacedTabs(): Promise<Record<number, number> | undefined> {
    const stored = (await chrome.storage.local.get(LIVE_CAPTURE_KEY).catch(() => ({})) as Record<string, { replacedTabs?: Record<number, number> } | undefined>)[LIVE_CAPTURE_KEY];
    return stored?.replacedTabs;
  }

  /** Why the background paused this recording, if it did: lets the panel explain it after it was closed and reopened. */
  async getPauseReason(sessionId: string): Promise<PauseReason | null> {
    return autoPauseReason(await this.storedBinding(sessionId).catch(() => undefined), sessionId);
  }

  /**
   * The panel opened (or the worker started) after the browser was closed and opened again: a recording that says it is
   * live but has none of its tabs is marked paused in storage, like the background does on start. Returns why, if so.
   */
  async recoverAfterRestart(sessionId: string): Promise<PauseReason | null> {
    try {
      const stored = (await chrome.storage.local.get(LIVE_CAPTURE_KEY))[LIVE_CAPTURE_KEY] as Parameters<typeof pauseIfTabsGone>[0] & { recordingId?: string } | undefined;
      if (!stored || stored.recordingId !== sessionId || !Array.isArray(stored.sessionTabIds)) return null;
      const paused = await pauseIfTabsGone(stored, (id) => chrome.tabs.get(id));
      if (!paused) return autoPauseReason(stored, sessionId);
      const latest = (await chrome.storage.local.get(LIVE_CAPTURE_KEY))[LIVE_CAPTURE_KEY] as { recordingId?: string; status?: string } | undefined;
      if (latest?.recordingId === sessionId && latest.status === 'recording') await chrome.storage.local.set({ [LIVE_CAPTURE_KEY]: { ...latest, ...paused } });
      return 'browser-restarted';
    } catch {
      return null;
    }
  }

  /**
   * Pause a recording that stopped capturing when the browser closed. The time since its last step is not recording
   * time, so the open segment ends there (or where it started) and the timer does not count the closed browser.
   */
  async pauseAfterRestart(sessionId: string): Promise<SessionSnapshot> {
    const session = await db.sessions.get(sessionId);
    if (session?.status === 'recording') {
      const steps = await db.actions.where('sessionId').equals(sessionId).toArray();
      const lastStepAt = steps.reduce((latest, a) => Math.max(latest, a.timestamp ?? 0), 0);
      const segments = session.segments.map((seg) =>
        seg.endedAt === null ? { ...seg, endedAt: Math.min(Date.now(), Math.max(seg.startedAt, lastStepAt)) } : seg
      );
      await db.sessions.put({ ...session, segments });
    }
    return this.pauseSession(sessionId);
  }

  /**
   * The recorded tab was closed: record the tab the person is on now, as long as it shows the recorded site.
   * A tab id the browser no longer has counts as closed too (the background never hears about tabs that closed with
   * the browser).
   */
  private async bindTabIfNoneLeft(sessionId: string): Promise<void> {
    const stored = await this.storedBinding(sessionId);
    if (!stored) return;
    const ids = stored.sessionTabIds ?? [];
    const open = await Promise.all(ids.map((id) => chrome.tabs.get(id).then(() => true, () => false)));
    if (!hasNoSessionTab({ sessionTabIds: ids.filter((_, i) => open[i]) })) return;
    const tab = await resolveTargetTab();
    const answer = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_REBIND_CAPTURE',
      recordingId: sessionId,
      tabId: tab.id,
    })) as { ok?: boolean; reason?: string; allowedOrigin?: string } | undefined;
    if (answer?.ok) return;
    if (answer?.reason === 'origin') throw new Error(`Open a page on ${answer.allowedOrigin ?? 'the recorded site'}, then press Resume.`);
    throw new Error('The recording could not use this tab. Open the recorded page, then press Resume.');
  }

  override async stopSession(sessionId: string): Promise<SessionSnapshot> {
    await flushPageOutcomes();
    await this.drainPendingEvents(sessionId);
    await chrome.runtime
      .sendMessage({
        type: 'BHRAMASTRA_SET_CAPTURE_STATUS',
        recordingId: sessionId,
        status: 'stopped',
      })
      .catch(() => {});
    return super.stopSession(sessionId);
  }

  /** Stops recording on one other site; the rest of the recording goes on. */
  async unfollowOrigin(origin: string): Promise<void> {
    const session = await this.getCurrentSession();
    const id = session.session?.id;
    if (!id) return;
    // The gap about it reaches the panel with the next pending events.
    await chrome.runtime.sendMessage({ type: 'BHRAMASTRA_UNFOLLOW_ORIGIN', recordingId: id, origin }).catch(() => {});
  }

  override async resetSession(): Promise<void> {
    await chrome.runtime
      .sendMessage({ type: 'BHRAMASTRA_CLEAR_CAPTURE' })
      .catch(() => {});
    return super.resetSession();
  }

  override async pickElement(target?: TargetApp): Promise<PickedElement> {
    const tabId = (await getBoundTabId()) ?? (await resolveTargetTab()).id!;
    const replaced = await this.replacedTabs();
    return new Promise<PickedElement>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        chrome.runtime.onMessage.removeListener(listener);
        void super.pickElement(target).then(resolve);
      }, 15_000);

      const listener = (
        msg: { type?: string; picked?: PickedElement },
        sender?: chrome.runtime.MessageSender
      ) => {
        if (msg?.type === 'BHRAMASTRA_ELEMENT_PICKED' && msg.picked && !settled) {
          settled = true;
          clearTimeout(timer);
          chrome.runtime.onMessage.removeListener(listener);
          // The sender tells us which tab/frame the element lives in, so the
          // checkpoint can be evaluated and replayed in the right frame.
          resolve({
            ...msg.picked,
            sourceTabId: canonicalTabId(replaced, sender?.tab?.id ?? tabId),
            sourceFrameId: sender?.frameId ?? 0,
          });
        }
      };

      chrome.runtime.onMessage.addListener(listener);
      chrome.tabs
        .sendMessage(tabId, { type: 'BHRAMASTRA_ENTER_PICKER' })
        .catch(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            chrome.runtime.onMessage.removeListener(listener);
            void super.pickElement(target).then(resolve);
          }
        });
    });
  }

  override async pickTable(options?: { manual?: boolean }): Promise<PickedTable> {
    const tabId = (await getBoundTabId()) ?? (await resolveTargetTab()).id!;
    const replaced = await this.replacedTabs();
    // Never falls back to mock data: a table the tester did not pick must not become a check.
    return new Promise<PickedTable>((resolve, reject) => {
      let settled = false;
      const done = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        chrome.runtime.onMessage.removeListener(listener);
        finish();
      };
      // Whatever ends the wait, the picker in the page is switched off: one left on would swallow the next real click.
      const cancel = () => { chrome.tabs.sendMessage(tabId, { type: 'BHRAMASTRA_CANCEL_TABLE_PICKER' }).catch(() => {}); };
      const timer = setTimeout(() => done(() => { cancel(); reject(new Error('No table picked')); }), 15_000);
      const listener = (
        msg: { type?: string; picked?: PickedTable; error?: string },
        sender?: chrome.runtime.MessageSender
      ) => {
        if (msg?.type !== 'BHRAMASTRA_TABLE_PICKED') return;
        if (msg.picked) {
          const picked = msg.picked;
          done(() =>
            resolve({ ...picked, sourceTabId: canonicalTabId(replaced, sender?.tab?.id ?? tabId), sourceFrameId: sender?.frameId ?? 0 })
          );
        } else {
          done(() => reject(new Error(msg.error || 'No table picked')));
        }
      };
      chrome.runtime.onMessage.addListener(listener);
      chrome.tabs
        .sendMessage(tabId, { type: 'BHRAMASTRA_ENTER_TABLE_PICKER', ...(options?.manual ? { manual: true } : {}) })
        .catch(() => done(() => reject(new Error('No table picked'))));
    });
  }

  override async addCheckpoint(
    input: NewCheckpointInput
  ): Promise<CheckpointItem> {
    const session = await db.sessions.get(input.sessionId);
    const resolvedPage = input.pageName?.trim() || session?.currentPageName;
    const expected = input.expectedValue.trim();

    let status: CheckpointItem['status'] = 'pass';
    let actualValue = expected || 'Matched';

    const tabId = await getBoundTabId();
    if (input.kind === 'pdf' && input.pdf) {
      // Read here in the panel, never in the page or the worker: the file the tester chose, or the tab's own address.
      const tabUrl = tabId !== null ? (await chrome.tabs.get(tabId).catch(() => undefined))?.url : undefined;
      const result = await checkPdfNow(input.pdf, { file: input.pdfFile, tabUrl });
      status = result.status;
      actualValue = result.message;
    } else if (tabId !== null) {
      try {
        const selected = input.locator?.candidates.find(
          (candidate) => candidate.id === input.locator?.selectedId
        );
        const evalResult = (await chrome.tabs.sendMessage(
          tabId,
          {
            type: 'BHRAMASTRA_EVALUATE_CHECKPOINT',
            kind: input.kind,
            selector: input.selector,
            steps: selected?.steps,
            expectedValue: expected,
            requireExists: input.requireExists,
            ...(input.kind === 'table' && input.table ? { table: input.table } : {}),
          },
          { frameId: input.sourceFrameId ?? 0 }
        )) as { status?: CheckpointItem['status']; actualValue?: string } | undefined;
        if (evalResult?.status && evalResult.actualValue !== undefined) {
          status = evalResult.status;
          actualValue = evalResult.actualValue;
        }
      } catch {
        return super.addCheckpoint(input);
      }
    } else {
      return super.addCheckpoint(input);
    }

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
      status,
      ...(input.table ? { table: input.table } : {}),
      ...(input.pdf ? { pdf: input.pdf } : {}),
      ...(input.kind === 'hidden' ? { requireExists: input.requireExists !== false } : {}),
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
      locator: checkpoint.locator,
      sourceTabId: checkpoint.sourceTabId,
      sourceFrameId: checkpoint.sourceFrameId,
      durationMs: 0,
      result: checkpoint.status === 'pass' ? 'Passed' : 'Failed',
      verified: checkpoint.status === 'pass',
    };

    await db.transaction('rw', db.checkpoints, db.actions, async () => {
      await db.checkpoints.put(checkpoint);
      await db.actions.put(checkpointAction);
    });

    return checkpoint;
  }

  override subscribeActions(
    sessionId: string,
    onUpdate: (update: MockStreamUpdate) => void
  ): () => void {
    void this.drainPendingEvents(sessionId, onUpdate);

    // The recorded tab may have been closed while the panel was shut.
    void chrome.storage.local
      .get(LIVE_CAPTURE_KEY)
      .then((stored) => {
        const reason = autoPauseReason(stored[LIVE_CAPTURE_KEY], sessionId);
        if (reason) onUpdate(reason === 'tab-closed' ? { tabClosed: true } : { pausedReason: reason });
      })
      .catch(() => {});

    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      const reason = areaName === 'local' ? autoPauseReason(changes[LIVE_CAPTURE_KEY]?.newValue, sessionId) : null;
      if (reason) onUpdate(reason === 'tab-closed' ? { tabClosed: true } : { pausedReason: reason });
      // Events were queued, or the background lost some and the count changed.
      const queued = areaName === 'local' && Boolean(changes[PENDING_EVENTS_KEY]);
      const lost = areaName === 'session' && Boolean(changes[LOST_EVENTS_KEY]);
      if (!queued && !lost) return;
      void this.drainPendingEvents(sessionId, onUpdate);
    };

    chrome.storage.onChanged.addListener(onStorageChange);
    return () => {
      chrome.storage.onChanged.removeListener(onStorageChange);
    };
  }
}

export const liveSessionService = new LiveSessionService();
