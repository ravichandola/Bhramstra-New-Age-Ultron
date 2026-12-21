import { PDF_GAP } from '../content/gaps';
import type { ActionItem } from '../types/session';
import { createLostEvents } from '../shared/lostEvents';
import { createPendingQueue } from '../shared/pendingQueue';
import type { LocatorPlan } from '../locators/types';
import { defineBackground } from 'wxt/utils/define-background';
import { registerWorkbenchHello } from '../apiWorkbench/extensionHello';
import { isWorkbenchPageMessage, registerWorkbenchExecute } from '../apiWorkbench/registerExecute';
import { handleScanRuntimeMessage } from '../scan/extensionWorker';
import {
  formatNavigationRoute,
  getOrigin,
  isSupportedPageUrl,
} from '../shared/sanitize';
import { flowKindOf } from '../shared/flowProviders';
import { canStopSite, decideFollow, isCaptureOrigin, pageKeyOf, withFollowed, withUnfollowedSite, type FollowKind } from '../shared/followOrigins';
import { otherSitesOn, readRecorderPrefs } from '../shared/recorderPrefs';
import { BASIC_AUTH_LABEL, basicAuthToNote } from '../shared/basicAuth';
import { afterTabClosed, canonicalTabId, pauseIfTabsGone, rebind, withPanelStatus, type PauseReason, type RebindResult } from '../shared/sessionTabs';
import { classifyNavigation } from '../shared/classifyNavigation';
import { planHistoryStep, historyNavigationLabel, historyNavigationOf, type NavTrail } from '../shared/historyNavigation';
import type { VitalsEvent } from '../features/metrics/webVitalsTypes';
import type { ActionKind, ActionOutcome, ActionPageEvent, DropTarget } from '../types/session';

const LIVE_CAPTURE_KEY = 'bhramastra:liveCapture';
const PENDING_EVENTS_KEY = 'bhramastra:pendingLiveEvents';

export interface LiveCaptureBinding {
  recordingId: string;
  tabId: number;
  sessionTabIds: number[];
  allowedOrigin: string;
  lastRoute?: string;
  startedAt?: number;
  status: 'recording' | 'paused' | 'stopped';
  /** Set when the background paused the recording itself: the last recorded tab was closed. */
  pausedReason?: PauseReason;
  /** A tab Resume bound after the recorded one closed, and the recorded tab it stands in for. */
  replacedTabs?: Record<number, number>;
  /** Sign-in and payment providers the journey went through, and other sites the tab went to; recorded like the app itself. */
  followOrigins?: string[];
  /** What each followed origin is for. */
  followKinds?: Record<string, FollowKind>;
  /** Sites the user stopped recording on; never followed again in this recording. */
  skipOrigins?: string[];
  /** Per tab: the routes visited, so a Back or Forward can be told apart. */
  navTrails?: Record<number, NavTrail>;
  /** Origins that already asked for a browser sign-in dialog, noted once each. */
  authOrigins?: string[];
  /** When a page script last asked for Back, Forward or Go: the traversal that follows is its own click's. */
  pageHistoryAt?: number;
}

export interface LiveCapturedActionPayload {
  id: string;
  recordingId: string;
  kind: ActionKind;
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
  dropTarget?: DropTarget;
  gesture?: ActionItem['gesture'];
  position?: ActionItem['position'];
  inferred?: ActionItem['inferred'];
  scrollReveal?: ActionItem['scrollReveal'];
  /** Set for a step recorded on a page that is not the app: a sign-in or payment provider, or another site. */
  pageOrigin?: string;
  pageFlow?: FollowKind;
}

export type PendingLiveEvent =
  | { kind: 'action'; payload: LiveCapturedActionPayload }
  | { kind: 'gap'; recordingId: string; reason: string; route: string; timestamp: number; stoppedOrigin?: string }
  | { kind: 'external'; recordingId: string; origin: string; timestamp: number; frame?: boolean; followed?: FollowKind }
  | { kind: 'vitals'; recordingId: string; event: VitalsEvent }
  | { kind: 'outcome'; recordingId: string; actionId: string; outcome: ActionOutcome }
  | { kind: 'actionEvent'; recordingId: string; actionId: string; event: ActionPageEvent };

let lastNavRecord: { tabId: number; route: string; at: number } | null = null;

/** The only place the pending-event list is changed. The panel empties it by asking us (BHRAMASTRA_TAKE_PENDING). */
let queue: ReturnType<typeof createPendingQueue<PendingLiveEvent>> | null = null;
/** Created on first use: `chrome` does not exist while the build inspects this file. */
const pendingQueue = {
  get q() {
    return (queue ??= createPendingQueue<PendingLiveEvent>(chrome.storage.local, PENDING_EVENTS_KEY, () => void lostEvents.record()));
  },
  append: (e: PendingLiveEvent) => pendingQueue.q.append(e),
  take: () => pendingQueue.q.take(),
  clear: () => pendingQueue.q.clear(),
};
/** Steps that could not be saved are counted here, and the panel turns the count into a gap. */
let lost: ReturnType<typeof createLostEvents> | null = null;
const lostEvents = {
  get l() {
    return (lost ??= createLostEvents(chrome.storage.session, chrome.action));
  },
  record: () => lostEvents.l.record(),
  peek: () => lostEvents.l.peek(),
  acknowledge: (n: number) => lostEvents.l.acknowledge(n),
};
const enqueuePendingEvent = (event: PendingLiveEvent): Promise<void> => pendingQueue.append(event).catch(() => lostEvents.record());

async function getBinding(): Promise<LiveCaptureBinding | null> {
  try {
    const result = await chrome.storage.local.get(LIVE_CAPTURE_KEY);
    const val = result[LIVE_CAPTURE_KEY] as LiveCaptureBinding | undefined;
    if (val && typeof val.recordingId === 'string' && typeof val.tabId === 'number') {
      const sessionTabIds = Array.isArray(val.sessionTabIds)
        ? val.sessionTabIds
        : [val.tabId];
      return { ...val, sessionTabIds };
    }
  } catch {
    // Ignore storage read failure
  }
  return null;
}

/**
 * A recording that says it is live but has none of its tabs (the browser was closed and opened again, which sends no
 * tab-closed events) is paused and says why. Reads and writes only storage, so it is safe on every worker start.
 */
async function pauseIfTabsAreGone(strict: boolean): Promise<void> {
  const binding = await getBinding();
  if (!binding || binding.status !== 'recording') return;
  const paused = await pauseIfTabsGone(binding, (id) => chrome.tabs.get(id), strict);
  if (!paused) return;
  await updateBinding((b) => (b.recordingId === binding.recordingId && b.status === 'recording' ? paused : b));
}

/** Follow changes are written one at a time: two quick hops must not overwrite each other and lose a site. */
let followWrites: Promise<unknown> = Promise.resolve();
function updateBinding(change: (binding: LiveCaptureBinding) => LiveCaptureBinding): Promise<LiveCaptureBinding | null> {
  const run = followWrites.then(async () => {
    const current = await getBinding();
    if (!current) return null;
    const next = change(current);
    if (next !== current) await chrome.storage.local.set({ [LIVE_CAPTURE_KEY]: next });
    return next;
  });
  followWrites = run.catch(() => {});
  return run;
}

function isSessionTab(binding: LiveCaptureBinding, tabId: number | undefined): boolean {
  if (typeof tabId !== 'number') return false;
  return binding.tabId === tabId || binding.sessionTabIds.includes(tabId);
}

async function ensureContentScriptAndState(
  tabId: number,
  recordingId: string | null
): Promise<void> {
  try {
    const ack = (await chrome.tabs.sendMessage(tabId, {
      type: 'BHRAMASTRA_SET_RECORDING',
      recordingId,
    })) as { ok?: boolean } | undefined;
    // Only the recorder's own reply counts. sendMessage also resolves (with undefined) when some OTHER script of this
    // extension is listening in the tab, such as the AI tester's, and that used to hide a missing recorder.
    if (ack?.ok) return;
  } catch {
    // Content script not yet injected on an already-open tab; inject now if recording
  }

  if (!recordingId || !chrome.scripting?.executeScript) return;
  // One frame the browser refuses (ads, embeds, error pages) rejects an allFrames call for every frame, which left
  // busy sites like YouTube with no recorder at all. So the top frame goes first and alone, then the rest.
  const inject = (target: chrome.scripting.InjectionTarget) =>
    chrome.scripting
      .executeScript({ target, files: ['content-scripts/content.js'] })
      .then(() => true)
      .catch(() => false);
  const topOk = await inject({ tabId });
  await inject({ tabId, allFrames: true });
  if (!topOk) return; // Restricted page: nothing can record here.
  await chrome.tabs
    .sendMessage(tabId, { type: 'BHRAMASTRA_SET_RECORDING', recordingId })
    .catch(() => {});
}

export default defineBackground(() => {
  registerWorkbenchHello();
  registerWorkbenchExecute();
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
  if (typeof chrome !== 'undefined' && chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {});
  }

  // Every worker start: a stopped worker leaves the tabs open, a browser restart does not.
  void pauseIfTabsAreGone(false).catch(() => {});
  chrome.runtime.onStartup?.addListener(() => {
    void pauseIfTabsAreGone(true).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // The Workbench listener answers these, and a reply from here would be delivered first.
    if (isWorkbenchPageMessage(message)) return false;
    if (handleScanRuntimeMessage(message, sender, sendResponse)) {
      return true;
    }

    void (async () => {
      if (!message || typeof message.type !== 'string') {
        sendResponse({ ok: false });
        return;
      }

      switch (message.type) {
        case 'BHRAMASTRA_START_CAPTURE': {
          const tabId = message.tabId as number;
          const binding: LiveCaptureBinding = {
            recordingId: message.recordingId as string,
            tabId,
            sessionTabIds: [tabId],
            allowedOrigin: message.allowedOrigin as string,
            lastRoute:
              typeof message.entryRoute === 'string'
                ? message.entryRoute
                : undefined,
            startedAt: Date.now(),
            status: 'recording',
          };
          await pendingQueue.clear();
          await chrome.storage.local.set({ [LIVE_CAPTURE_KEY]: binding });
          await ensureContentScriptAndState(binding.tabId, binding.recordingId);
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_SET_CAPTURE_STATUS': {
          const status = message.status as LiveCaptureBinding['status'];
          // Through the write queue, so a tab closing at the same moment cannot be overwritten by this write.
          // Resume and Stop clear the pause reason; a pause keeps it (see `withPanelStatus`).
          const updated = await updateBinding((b) => (b.recordingId !== message.recordingId ? b : withPanelStatus(b, status)));
          if (updated && updated.recordingId === message.recordingId) {
            const targetRecordingId = status === 'recording' ? updated.recordingId : null;
            await Promise.all(updated.sessionTabIds.map((id) => ensureContentScriptAndState(id, targetRecordingId)));
          }
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_REBIND_CAPTURE': {
          // Resume after the recorded tab closed: record the tab the person is on, if it shows the recorded site.
          // Only the panel asks, and the page is read here, not taken from the message.
          const fromPanel = !sender.tab || !!sender.url?.startsWith(chrome.runtime.getURL(''));
          const tab = fromPanel && typeof message.tabId === 'number' ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
          const outcome: { result: RebindResult<LiveCaptureBinding> } = { result: { ok: false, reason: 'no-recording' } };
          if (tab?.id !== undefined) {
            await updateBinding((b) => {
              outcome.result = rebind(b, { recordingId: message.recordingId, tabId: tab.id, url: tab.url });
              return outcome.result.ok ? outcome.result.binding : b;
            });
          }
          const result = outcome.result;
          if (result.ok && result.navigatedTo) {
            // The new tab is on another page: replay has to go there too.
            await enqueuePendingEvent({
              kind: 'action',
              payload: {
                id: crypto.randomUUID(),
                recordingId: message.recordingId as string,
                kind: 'navigation',
                elementType: 'navigation',
                label: `Navigate to ${result.navigatedTo}`,
                selector: 'window.location.pathname',
                durationMs: 0,
                result: `Route changed → ${result.navigatedTo}`,
                timestamp: Date.now(),
              },
            });
          }
          sendResponse(result.ok ? { ok: true } : { ok: false, reason: result.reason, allowedOrigin: result.allowedOrigin });
          return;
        }

        case 'BHRAMASTRA_CLEAR_CAPTURE': {
          const current = await getBinding();
          if (current) {
            await Promise.all(
              current.sessionTabIds.map((id) =>
                ensureContentScriptAndState(id, null)
              )
            );
          }
          await pendingQueue.clear();
          await chrome.storage.local.remove([LIVE_CAPTURE_KEY]);
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_UNFOLLOW_ORIGIN': {
          // Only the side panel may stop a site; a page cannot.
          const origin = typeof message.origin === 'string' ? message.origin : '';
          const fromPanel = !sender.tab || !!sender.url?.startsWith(chrome.runtime.getURL(''));
          const before = await getBinding();
          if (!canStopSite({ fromPanel, binding: before, recordingId: message.recordingId, origin })) {
            sendResponse({ ok: false });
            return;
          }
          const after = await updateBinding((b) => withUnfollowedSite(b, origin));
          if (!after) {
            sendResponse({ ok: false });
            return;
          }
          // Session tabs now on that site stop recording; the others are left alone.
          await Promise.all(
            after.sessionTabIds.map(async (id) => {
              const tab = await chrome.tabs.get(id).catch(() => null);
              if (tab?.url && getOrigin(tab.url) === origin) await ensureContentScriptAndState(id, null);
            })
          );
          await enqueuePendingEvent({
            kind: 'gap',
            recordingId: after.recordingId,
            reason: `Stopped recording on ${origin}. Steps there are not captured.`,
            route: after.lastRoute ?? '/',
            timestamp: Date.now(),
            stoppedOrigin: origin,
          });
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_GET_CAPTURE_STATE': {
          const binding = await getBinding();
          const senderOrigin = sender.tab?.url ? getOrigin(sender.tab.url) : null;
          if (
            binding &&
            binding.status === 'recording' &&
            isSessionTab(binding, sender.tab?.id) &&
            isCaptureOrigin(binding, senderOrigin)
          ) {
            sendResponse({ recordingId: binding.recordingId });
          } else {
            sendResponse({ recordingId: null });
          }
          return;
        }

        case 'BHRAMASTRA_CONTENT_ACTION': {
          const binding = await getBinding();
          const payload = message.payload as LiveCapturedActionPayload | undefined;
          const senderOrigin = sender.tab?.url ? getOrigin(sender.tab.url) : null;
          if (
            binding &&
            binding.status === 'recording' &&
            payload &&
            payload.recordingId === binding.recordingId &&
            isSessionTab(binding, sender.tab?.id) &&
            (!senderOrigin || isCaptureOrigin(binding, senderOrigin))
          ) {
            if (typeof sender.tab?.id === 'number' && sender.tab.id !== binding.tabId) {
              const senderTabId = sender.tab.id;
              await updateBinding((b) => ({ ...b, tabId: senderTabId }));
            }
            const enrichedPayload: LiveCapturedActionPayload =
              typeof sender.frameId === 'number' &&
              sender.frameId > 0 &&
              !payload.frameLabel
                ? {
                    ...payload,
                    frameLabel: 'iframe',
                    frameSelector: payload.frameSelector ?? 'iframe',
                    label: payload.label.includes('(in iframe')
                      ? payload.label
                      : `${payload.label} (in iframe)`,
                  }
                : payload;
            const pageOrigin = senderOrigin && senderOrigin !== binding.allowedOrigin ? senderOrigin : undefined;
            const pageFlow = pageOrigin ? binding.followKinds?.[pageOrigin] : undefined;
            await enqueuePendingEvent({ kind: 'action', payload: { ...enrichedPayload, sourceTabId: canonicalTabId(binding.replacedTabs, sender.tab?.id), sourceFrameId: sender.frameId, ...(pageOrigin ? { pageOrigin } : {}), ...(pageFlow ? { pageFlow } : {}) } });
          }
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_ACK_LOST': {
          if (typeof message.count === 'number' && message.count > 0) await lostEvents.acknowledge(message.count);
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_TAKE_PENDING': {
          const events = await pendingQueue.take();
          sendResponse({ ok: true, events, lostEvents: await lostEvents.peek() });
          return;
        }

        case 'BHRAMASTRA_PAGE_HISTORY': {
          const binding = await getBinding();
          if (binding && binding.status === 'recording' && message.recordingId === binding.recordingId && isSessionTab(binding, sender.tab?.id)) {
            await chrome.storage.local.set({ [LIVE_CAPTURE_KEY]: { ...binding, pageHistoryAt: Date.now() } });
          }
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_CONTENT_GAP': {
          const binding = await getBinding();
          if (
            binding &&
            binding.status === 'recording' &&
            message.recordingId === binding.recordingId &&
            isSessionTab(binding, sender.tab?.id)
          ) {
            await enqueuePendingEvent({
              kind: 'gap',
              recordingId: binding.recordingId,
              reason: String(message.reason ?? 'Unsupported interaction'),
              route: String(message.route ?? '/'),
              timestamp: Date.now(),
            });
          }
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_CONTENT_OUTCOME': {
          const binding = await getBinding();
          const outcome = message.outcome as ActionOutcome | undefined;
          if (
            binding &&
            (binding.status === 'recording' || binding.status === 'paused') &&
            outcome &&
            typeof message.actionId === 'string' &&
            message.recordingId === binding.recordingId &&
            isSessionTab(binding, sender.tab?.id)
          ) {
            await enqueuePendingEvent({
              kind: 'outcome',
              recordingId: binding.recordingId,
              actionId: message.actionId,
              outcome,
            });
          }
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_CONTENT_ACTION_EVENT': {
          const binding = await getBinding();
          const event = message.event as ActionPageEvent | undefined;
          if (
            binding &&
            (binding.status === 'recording' || binding.status === 'paused') &&
            event &&
            (event.kind === 'dialog' || event.kind === 'permission') &&
            typeof message.actionId === 'string' &&
            message.recordingId === binding.recordingId &&
            isSessionTab(binding, sender.tab?.id)
          ) {
            await enqueuePendingEvent({ kind: 'actionEvent', recordingId: binding.recordingId, actionId: message.actionId, event });
          }
          sendResponse({ ok: true });
          return;
        }

        case 'BHRAMASTRA_CONTENT_VITALS': {
          const binding = await getBinding();
          const event = message.event as VitalsEvent | undefined;
          const senderOrigin = sender.tab?.url ? getOrigin(sender.tab.url) : null;
          if (
            binding &&
            binding.status === 'recording' &&
            event &&
            message.recordingId === binding.recordingId &&
            isSessionTab(binding, sender.tab?.id) &&
            // Another site's load times are not the app's: they would be mixed into its performance summary.
            (!senderOrigin || (isCaptureOrigin(binding, senderOrigin) && binding.followKinds?.[senderOrigin] !== 'site'))
          ) {
            await enqueuePendingEvent({
              kind: 'vitals',
              recordingId: binding.recordingId,
              event,
            });
          }
          sendResponse({ ok: true });
          return;
        }

        default:
          sendResponse({ ok: false });
      }
    })();
    return true;
  });

  const registerChildTab = async (parentTabId: number | undefined, childTabId: number | undefined) => {
    if (typeof parentTabId !== 'number' || typeof childTabId !== 'number') return;
    const binding = await getBinding();
    if (!binding || binding.status !== 'recording') return;
    if (!isSessionTab(binding, parentTabId)) return;

    await updateBinding((b) => ({
      ...b,
      tabId: childTabId,
      sessionTabIds: b.sessionTabIds.includes(childTabId) ? b.sessionTabIds : [...b.sessionTabIds, childTabId],
    }));
    await ensureContentScriptAndState(childTabId, binding.recordingId);
  };

  if (chrome.tabs?.onCreated) {
    chrome.tabs.onCreated.addListener((tab) => {
      void registerChildTab(tab.openerTabId, tab.id);
    });
  }

  if (chrome.webNavigation?.onCreatedNavigationTarget) {
    chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
      void registerChildTab(details.sourceTabId, details.tabId);
    });
  }

  if (chrome.tabs?.onActivated) {
    chrome.tabs.onActivated.addListener((activeInfo) => {
      void (async () => {
        const binding = await getBinding();
        if (!binding || binding.status !== 'recording') return;
        if (!isSessionTab(binding, activeInfo.tabId)) return;
        const tab = await chrome.tabs.get(activeInfo.tabId).catch(() => null);
        const activeOrigin = tab?.url ? getOrigin(tab.url) : null;
        if (tab?.url && activeOrigin && isCaptureOrigin(binding, activeOrigin)) {
          const lastRoute = pageKeyOf(activeOrigin, binding.allowedOrigin, formatNavigationRoute(tab.url));
          await updateBinding((b) => ({ ...b, tabId: activeInfo.tabId, lastRoute }));
          await ensureContentScriptAndState(activeInfo.tabId, binding.recordingId);
        }
      })();
    });
  }

  if (chrome.tabs?.onRemoved) {
    chrome.tabs.onRemoved.addListener((closedTabId) => {
      // The last recorded tab closing pauses the recording (see afterTabClosed); the panel then says why.
      void updateBinding((b) => afterTabClosed(b, closedTabId) ?? b);
    });
  }

  const handleNav = async (
    tabId: number,
    frameId: number,
    url: string,
    source: 'committed' | 'history',
    history: 'reload' | 'back-or-forward' | null = null
  ) => {
    let binding = await getBinding();
    if (!binding || binding.status !== 'recording' || !isSessionTab(binding, tabId)) return;

    // Third-party frames matter only while the tab's top page is the app, not on a followed site.
    let tabTopIsApp = true;
    if (frameId !== 0) {
      try {
        const tab = await chrome.tabs.get(tabId);
        tabTopIsApp = !tab.url || getOrigin(tab.url) === binding.allowedOrigin;
      } catch {
        tabTopIsApp = true;
      }
    }
    const cls = classifyNavigation({
      frameId,
      url,
      allowedOrigin: binding.allowedOrigin,
      captureOrigins: (binding.followOrigins ?? []).filter((o) => binding!.followKinds?.[o] === 'site'),
      tabTopIsApp,
      isSupportedUrl: isSupportedPageUrl(url),
      originOf: getOrigin,
    });
    if (cls.kind === 'ignore') return;
    if (cls.kind === 'external' && cls.frame) {
      // A frame (at any nesting depth) committed to another origin: the app embeds a third party.
      await enqueuePendingEvent({
        kind: 'external',
        recordingId: binding.recordingId,
        origin: cls.origin,
        timestamp: Date.now(),
        frame: true,
      });
      return;
    }

    const origin = cls.kind === 'external' ? cls.origin : binding.allowedOrigin;
    const route = formatNavigationRoute(url);

    // The app sent this tab to its sign-in or payment provider: keep recording there, it is part of the journey.
    // A site already followed as an ordinary site stays one, even for a page whose path looks like a sign-in.
    const knownSite = cls.kind === 'external' && binding.followKinds?.[cls.origin] === 'site';
    const flow = cls.kind === 'external' && !knownSite ? flowKindOf(url) : null;
    if (cls.kind === 'external' && origin && flow) {
      const followed = (binding.followOrigins ?? []).includes(origin);
      if (!followed) {
        await updateBinding((b) => withFollowed(b, origin, flow));
        // Ties the departure to the step that caused it (or records it), like any other external page.
        await enqueuePendingEvent({ kind: 'external', recordingId: binding.recordingId, origin, timestamp: Date.now() });
      }
      await ensureContentScriptAndState(tabId, binding.recordingId);
      return;
    }
    if (cls.kind === 'external' && origin && (binding.followOrigins ?? []).includes(origin) && binding.followKinds?.[origin] !== 'site') {
      // Still on a followed provider (its next page): nothing new to record about the navigation itself.
      await ensureContentScriptAndState(tabId, binding.recordingId);
      return;
    }

    // An ordinary other site: followed when the setting allows it (or it already is), so its steps are recorded too.
    let site = false;
    if (cls.kind === 'external' && origin && !flow) {
      const decision = decideFollow({ origin, state: binding, recordOtherSites: otherSitesOn(await readRecorderPrefs()), flow: null });
      if (decision.follow === 'site') {
        site = true;
        if (!(binding.followOrigins ?? []).includes(origin)) {
          const followedBinding = await updateBinding((b) => withFollowed(b, origin, 'site'));
          if (!followedBinding) return;
          binding = followedBinding;
          await enqueuePendingEvent({ kind: 'external', recordingId: binding.recordingId, origin, timestamp: Date.now(), followed: 'site' });
        }
      }
    }

    if (cls.kind === 'in-app' || site) {
      await ensureContentScriptAndState(tabId, binding.recordingId);
      const now = Date.now();
      // Routes of another site are told apart from the app's by their origin, so the same path on two sites is two pages.
      const key = pageKeyOf(origin, binding.allowedOrigin, route);
      // A whole tab showing a PDF: the browser's viewer takes no content script, so say what will be missing.
      if (frameId === 0 && /\.pdf($|\?)/i.test(route) && !/viewer\.html|[?&]file=/i.test(route) && binding.lastRoute !== key) {
        await enqueuePendingEvent({ kind: 'gap', recordingId: binding.recordingId, reason: PDF_GAP, route, timestamp: now });
      }
      // A reload lands on the route it was already on; the browser's Back and Forward are steps of their own.
      const { skip, trail, navigation } = planHistoryStep({ binding, tabId, route: key, history, now });
      if (skip) return;
      // Written to the stored binding as it is now: a follow or a Stop made while this ran must not be undone.
      const saveRoute = () => updateBinding((b) => ({ ...b, navTrails: { ...b.navTrails, [tabId]: trail }, tabId, lastRoute: key }));
      if (!navigation && binding.lastRoute === key) {
        return;
      }
      // Ignore initial client-side URL normalization right after pressing Start (e.g. /ref=nav_logo -> /)
      if (
        source === 'history' &&
        binding.startedAt &&
        now - binding.startedAt < 2500 &&
        key === '/'
      ) {
        await saveRoute();
        return;
      }
      if (
        !navigation &&
        lastNavRecord &&
        lastNavRecord.tabId === tabId &&
        (lastNavRecord.route === key ||
          (source === 'history' &&
            lastNavRecord.route.split('?')[0] === key.split('?')[0] &&
            now - lastNavRecord.at < 1500))
      ) {
        await saveRoute();
        return;
      }
      lastNavRecord = { tabId, route: key, at: now };
      await saveRoute();
      await enqueuePendingEvent({
        kind: 'action',
        payload: {
          id: crypto.randomUUID(),
          recordingId: binding.recordingId,
          kind: 'navigation',
          elementType: 'navigation',
          label: navigation ? historyNavigationLabel(navigation, route) : `Navigate to ${site ? new URL(origin).host : ''}${route}`,
          selector: 'window.location.pathname',
          durationMs: 0,
          result: `Route changed → ${route}`,
          timestamp: now,
          ...(site ? { pageOrigin: origin, pageFlow: 'site' as const } : {}),
        },
      });
    } else {
      // Any main-frame commit outside the app (link, window.open, form submit, redirect,
      // script navigation) lands here; the drain ties it to the step that caused it.
      if (origin) {
        await enqueuePendingEvent({
          kind: 'external',
          recordingId: binding.recordingId,
          origin,
          timestamp: Date.now(),
        });
      } else {
        await enqueuePendingEvent({
          kind: 'gap',
          recordingId: binding.recordingId,
          reason: `Navigated away from ${binding.allowedOrigin}. Recording is paused until you return.`,
          route,
          timestamp: Date.now(),
        });
      }
    }
  };

  // The server asked for HTTP basic auth: the browser shows its own dialog, which no page script can see.
  // Observing only (no blocking, no credentials read), and it needs no permission warning.
  const notedAuthOrigins = new Set<string>(); // fast path; the stored list stays the source of truth
  if (chrome.webRequest?.onAuthRequired) {
    chrome.webRequest.onAuthRequired.addListener(
      (details) => {
        void (async () => {
          const binding = await getBinding();
          if (!binding) return;
          const origin = basicAuthToNote(binding, details, isSessionTab(binding, details.tabId), notedAuthOrigins);
          if (!origin) return;
          await chrome.storage.local.set({ [LIVE_CAPTURE_KEY]: { ...binding, authOrigins: [...(binding.authOrigins ?? []), origin].slice(-10) } });
          await enqueuePendingEvent({
            kind: 'action',
            payload: {
              id: crypto.randomUUID(),
              recordingId: binding.recordingId,
              kind: 'navigation',
              elementType: 'navigation',
              label: BASIC_AUTH_LABEL,
              selector: 'window.location.pathname',
              durationMs: 0,
              result: `The browser asked ${origin} for a username and password. Replay: set BASIC_AUTH_USER and BASIC_AUTH_PASS.`,
              timestamp: Date.now(),
            },
          });
        })();
      },
      { urls: ['http://*/*', 'https://*/*'] }
    );
  }
  if (chrome.webNavigation?.onCommitted) {
    chrome.webNavigation.onCommitted.addListener((details) => {
      void handleNav(details.tabId, details.frameId, details.url, 'committed', historyNavigationOf(details.transitionType, details.transitionQualifiers));
    });
  }
  if (chrome.webNavigation?.onHistoryStateUpdated) {
    chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
      void handleNav(details.tabId, details.frameId, details.url, 'history', historyNavigationOf(details.transitionType, details.transitionQualifiers));
    });
  }
});
