import { isBlockStep } from '../blocks/model';
import type { ReusableBlock } from '../blocks/types';
import { navigationRoute } from '../services/exportService';
import type { ActionItem, RecordedPage } from '../types/session';
import { renumber } from './steps';
import type { TestCase, TestCaseRecording, TestCaseStep } from './types';

/**
 * Which page each step runs on. A step copied from another test case, or moved within one, can end up on a page
 * where its element is not. Pure: inputs are never changed.
 */

/** Marks an action that was added to a recording after it was taken (see transfer.ts). */
export const COPIED = '+copy-';

export interface PageProblem {
  /** The page the step was recorded on. */
  recorded: string;
  /** The page the test is on when it gets there. */
  current: string;
  /** False when the address carries an id that is different on every run, so opening it would be wrong. */
  fixable: boolean;
}

/** The route an action leaves the page on; undefined when it left the app. */
const routeAfter = (action: ActionItem, current: string | undefined): string | undefined => {
  if (action.kind === 'navigation') return navigationRoute(action) ?? (action.externalOrigin ? undefined : current);
  const changed = action.outcome?.urlChangedTo;
  return changed?.startsWith('/') && !action.frameSelector ? changed : current;
};

/** For every action of the original recording: the page it ran on, and the page once its navigations finished. */
export function recordedPages(recording: TestCaseRecording): Map<string, RecordedPage> {
  const own = recording.actions.filter((a) => !a.id.includes(COPIED)).sort((a, b) => a.step - b.step || a.timestamp - b.timestamp);
  const routes = new Map<number | undefined, string | undefined>();
  const open: { id: string; tab: number | undefined }[] = [];
  const pages = new Map<string, RecordedPage>();
  for (const action of own) {
    const tab = action.sourceTabId;
    const before = routes.has(tab) ? routes.get(tab) : routes.size === 0 ? recording.session.entryRoute : undefined;
    const after = routeAfter(action, before);
    routes.set(tab, after);
    if (action.kind === 'navigation') {
      // The click before it caused this: the click is over once the page is here.
      for (const waiting of open) if (waiting.tab === tab && after) pages.get(waiting.id)!.after = after;
      continue;
    }
    open.splice(0, open.length, { id: action.id, tab });
    if (before && after) pages.set(action.id, { before, after });
  }
  return pages;
}

const path = (route: string) => route.split('#')[0]!.split('?')[0]!.replace(/(.)\/$/, '$1');
/** A number, a UUID or a long mixed id in the path: made for that run only. */
const PER_RUN_ID = /\/(\d+|[0-9a-f]{8}-[0-9a-f-]{13,}|(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{16,})(?=\/|$)|REDACTED/;
const fixable = (route: string) => route.startsWith('/') && !PER_RUN_ID.test(route);

/**
 * The steps that would run on another page than they were recorded on, by step id. Follows the test from its first
 * page through every step, so copying, moving and deleting are all caught. A step is skipped when either page is
 * not known.
 */
export function pageProblems(tc: TestCase, recording: TestCaseRecording, blocks: readonly ReusableBlock[] = []): Map<string, PageProblem> {
  const own = recordedPages(recording);
  const byId = new Map(recording.actions.map((a) => [a.id, a]));
  const problems = new Map<string, PageProblem>();
  const mainTab = recording.actions.find((a) => typeof a.sourceTabId === 'number')?.sourceTabId;
  const routes = new Map<number | undefined, string | undefined>([[mainTab, recording.session.entryRoute]]);
  for (const step of tc.steps) {
    if (!step.included) continue;
    if (isBlockStep(step)) {
      // A block opens its own first page when needed; what counts is where it ends.
      const block = blocks.find((b) => b.id === step.blockId);
      const end = block?.recording.actions.reduce<string | undefined>((route, a) => routeAfter(a, route), block.recording.session.entryRoute);
      routes.set(mainTab, end);
      continue;
    }
    const action = step.actionId ? byId.get(step.actionId) : undefined;
    if (!action) continue;
    const tab = action.sourceTabId ?? mainTab;
    if (action.kind === 'navigation') {
      routes.set(tab, routeAfter(action, routes.get(tab)));
      continue;
    }
    const page = action.recordedPage ?? own.get(action.id);
    if (!page || action.pageOrigin) {
      if (action.pageOrigin) routes.delete(tab);
      continue;
    }
    const current = routes.get(tab);
    // A URL checkpoint looks at whatever page it is on, so it does not have to be somewhere first. A click that
    // navigates has a URL check too, about where it ends up: that one still needs its element.
    const urlCheckpoint = action.kind === 'checkpoint' && step.assertion === 'url_matches';
    if (current && !urlCheckpoint && path(current) !== path(page.before)) {
      problems.set(step.id, { recorded: page.before, current, fixable: fixable(page.before) });
    }
    routes.set(tab, page.after);
  }
  return problems;
}

/** The test case with a step before `stepId` that opens `route`. Null when the step or its action is not there. */
export function addPageStep(tc: TestCase, recording: TestCaseRecording, stepId: string, route: string, key: string): TestCase | null {
  const at = tc.steps.findIndex((s) => s.id === stepId);
  const target = recording.actions.find((a) => a.id === tc.steps[at]?.actionId);
  if (at < 0 || !target || !fixable(route)) return null;
  const earlier = tc.steps.slice(0, at).reverse().map((s) => recording.actions.find((a) => a.id === s.actionId)).find((a) => !!a);
  const id = `open${COPIED}${key}`;
  const action: ActionItem = {
    id,
    sessionId: target.sessionId,
    step: 0,
    kind: 'navigation',
    elementType: 'navigation',
    label: `Open ${route}`,
    selector: 'window.location',
    // Earlier than the step before it, so the spec opens the page instead of waiting for that click to lead there.
    timestamp: (earlier?.timestamp ?? target.timestamp) - 0.5,
    durationMs: 0,
    result: `Route changed → ${route}`,
    ...(typeof target.sourceTabId === 'number' ? { sourceTabId: target.sourceTabId } : {}),
  };
  const step: TestCaseStep = {
    id: `tcs-${id}`,
    actionId: id,
    step: 0,
    action: `Open ${route}`,
    expected: `URL matches ${route}`,
    assertion: 'url_matches',
    assertValue: route,
    target: '',
    observed: 'Added so the next step runs on the page it was recorded on',
    validation: 'inferred',
    included: true,
    edited: true,
  };
  return {
    ...tc,
    steps: renumber([...tc.steps.slice(0, at), step, ...tc.steps.slice(at)]),
    recording: { ...recording, actions: [...recording.actions, action] },
    restructured: true,
  };
}
