import { navigationRoute } from '../services/exportService';
import type { TestCaseTransform } from '../testcase/prepare';
import type { TestCase, TestCaseRecording, TestCaseStep } from '../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession, TestVariable } from '../types/session';
import { activeSteps } from '../testcase/branches';
import { isBlockStep, routeAfter, stepsAsUsed } from './model';
import type { ReusableBlock } from './types';

/**
 * Inlining blocks before a spec is built. The spec builder and the companion only ever see plain steps, actions and
 * checkpoints, so they need no change for blocks.
 *
 * Per use of a block (one block step), every inlined id gets the suffix `~<block step id>` and every inlined time
 * a small per-use offset, so two uses of the same block never share an action id, and a checkpoint still pairs
 * with its action (`createdAt === timestamp && selector`, as planTestCase and the spec builder match them).
 *
 * Entry navigation rule: a block replays from the page it was recorded on (`recording.session.entryRoute`). The
 * page the test is on where the block step stands is followed from the test's entry route through every replayed
 * navigation before it, earlier blocks included. When that page is a different route (or cannot be known, e.g.
 * after leaving the app), a "go to the block's entry route" step is inlined first; when it is the same route,
 * nothing is added, so state on the page (a filled cart, an open dialog) is kept. A block whose first replayed
 * action is itself a navigation to a route needs no extra step.
 *
 * A missing block (deleted, or not synced to this computer yet) becomes one check that always fails, titled with
 * what is missing, at the block step's place: the run fails there instead of silently skipping the steps.
 */

/** The separator between an inlined id and the block step it was inlined for. */
export const INLINED_SEPARATOR = '~';

/** Where an inlined action came from: its id in the block and the block step it was inlined for. */
export function inlinedFrom(actionId: string): { actionId: string; blockStepId: string } | null {
  const at = actionId.lastIndexOf(INLINED_SEPARATOR);
  if (at <= 0) return null;
  return { actionId: actionId.slice(0, at), blockStepId: actionId.slice(at + 1).replace(/-assert$/, '') };
}

/** Selector of the always-failing check for a missing block. Nothing in an app carries this attribute. */
export const missingBlockSelector = (blockId: string) => `[data-bhramastra-missing-block="${blockId.replace(/[^A-Za-z0-9._-]/g, '_')}"]`;

export function expandBlocks(blocks: readonly ReusableBlock[]): TestCaseTransform {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  return (tc) => (tc.steps.some(isBlockStep) ? expandTestCase(tc, byId) : tc);
}

/** What the walk over the steps knows so far: the replay's page, tab and last action time. */
interface Cursor {
  route: string | undefined;
  tab: number | undefined;
  lastTs: number | undefined;
}

interface Inlined {
  steps: TestCaseStep[];
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  variables: TestVariable[];
}

/** The recording the inlined parts are added to: the test case's own, or (none recorded) the first block's page. */
function baseRecording(tc: TestCase, byId: ReadonlyMap<string, ReusableBlock>): TestCaseRecording | undefined {
  if (tc.recording) return tc.recording;
  const first = tc.steps.filter(isBlockStep).map((s) => byId.get(s.blockId)).find((b) => !!b);
  if (!first) return undefined;
  const session: RecordingSession = { ...first.recording.session, id: tc.sessionId };
  return { session, actions: [], checkpoints: [] };
}

function advance(cursor: Cursor, action: ActionItem | undefined): void {
  if (!action) return;
  cursor.route = routeAfter(action, cursor.route);
  if (typeof action.sourceTabId === 'number') cursor.tab = action.sourceTabId;
  cursor.lastTs = action.timestamp;
}

function expandTestCase(tc: TestCase, byId: ReadonlyMap<string, ReusableBlock>): TestCase {
  const base = baseRecording(tc, byId);
  const hostActions = new Map((base?.actions ?? []).map((a) => [a.id, a]));
  const cursor: Cursor = {
    route: base?.session.entryRoute,
    tab: base?.actions.find((a) => typeof a.sourceTabId === 'number')?.sourceTabId,
    lastTs: undefined,
  };
  const steps: TestCaseStep[] = [];
  const added: Inlined = { steps: [], actions: [], checkpoints: [], variables: [...(base?.session.testData ?? [])] };
  let use = 0;

  /** Where the replay stood at each If, so its "no" side starts from there and not from the "yes" side. */
  const atDecision = new Map<string, Cursor>();
  const rewound = new Set<string>();

  for (const step of activeSteps(tc.steps)) {
    if (step.decision) atDecision.set(step.id, { ...cursor });
    const ref = step.branch;
    if (ref?.path === 'else' && !rewound.has(ref.decisionId)) {
      rewound.add(ref.decisionId);
      Object.assign(cursor, atDecision.get(ref.decisionId));
    }
    if (!isBlockStep(step)) {
      steps.push(step);
      if (step.actionId) advance(cursor, hostActions.get(step.actionId));
      continue;
    }
    use += 1;
    const block = byId.get(step.blockId);
    const part = block ? inlineBlock(block, step, use, cursor, tc.sessionId, added.variables) : missingBlock(step, cursor, tc.sessionId);
    steps.push(...part.steps);
    added.actions.push(...part.actions);
    added.checkpoints.push(...part.checkpoints);
    added.variables = part.variables.length ? part.variables : added.variables;
  }

  const renumbered = steps.map((s, i) => ({ ...s, step: i + 1 }));
  if (!base) return { ...tc, steps: renumbered };
  const testData = added.variables.length ? { testData: added.variables } : {};
  return {
    ...tc,
    steps: renumbered,
    recording: {
      session: { ...base.session, ...testData },
      actions: [...base.actions, ...added.actions],
      checkpoints: [...base.checkpoints, ...added.checkpoints],
    },
  };
}

/** Tab ids of the block mapped onto the replay's: its first tab is the tab the test is in; others are new tabs. */
function tabMapper(actions: readonly ActionItem[], hostTab: number | undefined, use: number): (tab: number | undefined) => number | undefined {
  const blockTabs = [...new Set(actions.map((a) => a.sourceTabId).filter((t): t is number => typeof t === 'number'))];
  const map = new Map(blockTabs.map((t, i) => [t, i === 0 ? hostTab : -(use * 1000 + i)]));
  return (tab) => (typeof tab === 'number' ? map.get(tab) : undefined);
}

/**
 * The block's variables added to the test's. A name the test already uses for a different value gets a suffix,
 * and the block's inputs follow the new name. Returns the merged list and the renames.
 */
export function mergeVariables(current: readonly TestVariable[], incoming: readonly TestVariable[]): { variables: TestVariable[]; renamed: Map<string, string> } {
  const variables = [...current];
  const renamed = new Map<string, string>();
  for (const v of incoming) {
    const same = variables.find((x) => x.name === v.name);
    if (same && same.envName === v.envName && same.defaultValue === v.defaultValue && same.secret === v.secret) continue;
    if (!same) {
      variables.push(v);
      continue;
    }
    let n = 2;
    while (variables.some((x) => x.name === `${v.name}_${n}`)) n += 1;
    const name = `${v.name}_${n}`;
    renamed.set(v.name, name);
    variables.push({ ...v, name, envName: `${v.envName}_${n}` });
  }
  return { variables, renamed };
}

function inlineBlock(
  block: ReusableBlock,
  blockStep: TestCaseStep,
  use: number,
  cursor: Cursor,
  sessionId: string,
  variables: readonly TestVariable[]
): Inlined {
  const suffix = `${INLINED_SEPARATOR}${blockStep.id}`;
  const offset = use / 1000;
  const { session, actions, checkpoints } = block.recording;
  const tab = tabMapper(actions, cursor.tab, use);
  const merged = mergeVariables(variables, session.testData ?? []);
  const byId = new Map(actions.map((a) => [a.id, a]));

  const inlinedActions = actions.map((a): ActionItem => {
    const sourceTabId = tab(a.sourceTabId);
    const dataRef = a.dataRef ? merged.renamed.get(a.dataRef) ?? a.dataRef : undefined;
    const { sourceTabId: _tab, dataRef: _ref, ...rest } = a;
    return {
      ...rest,
      id: `${a.id}${suffix}`,
      sessionId,
      timestamp: a.timestamp + offset,
      ...(sourceTabId !== undefined ? { sourceTabId } : {}),
      ...(dataRef ? { dataRef } : {}),
    };
  });
  const inlinedChecks = checkpoints.map((c): CheckpointItem => {
    const sourceTabId = tab(c.sourceTabId);
    const { sourceTabId: _tab, ...rest } = c;
    return { ...rest, id: `${c.id}${suffix}`, sessionId, createdAt: c.createdAt + offset, ...(sourceTabId !== undefined ? { sourceTabId } : {}) };
  });
  const used = stepsAsUsed(block.steps, blockStep);
  // A pause set on the block step happens once, before the first step it runs.
  const pausesBefore = blockStep.waitFixed && blockStep.timeoutSec ? used.findIndex((s) => s.included !== false) : -1;
  const steps = used.map((s, i): TestCaseStep => {
    const { blockId: _nested, actionId, branch: own, ...rest } = s;
    // The block's own Ifs keep their sides; everything else takes the side the block stands on.
    const side = own ? { ...own, decisionId: `${own.decisionId}${suffix}` } : blockStep.branch;
    // A longer limit set on the block step is for everything it runs.
    const wait = i === pausesBefore
      ? { timeoutSec: blockStep.timeoutSec, waitFixed: true }
      : !rest.timeoutSec && blockStep.timeoutSec && !blockStep.waitFixed ? { timeoutSec: blockStep.timeoutSec } : {};
    return { ...rest, ...wait, id: `${s.id}${suffix}`, ...(side ? { branch: side } : {}), ...(actionId && byId.has(actionId) ? { actionId: `${actionId}${suffix}` } : {}) };
  });

  const replayed = steps.filter((s) => s.included && s.actionId).map((s) => inlinedActions.find((a) => a.id === s.actionId)!);
  const entry = entryNavigation(block, replayed[0], cursor, suffix, sessionId);
  const out: Inlined = { steps, actions: inlinedActions, checkpoints: inlinedChecks, variables: merged.variables };
  if (entry) {
    out.steps = [blockStep.branch ? { ...entry.step, branch: blockStep.branch } : entry.step, ...steps];
    out.actions = [entry.action, ...inlinedActions];
    cursor.route = session.entryRoute;
  }
  for (const action of replayed) advance(cursor, action);
  return out;
}

/** The step that opens the block's page first, when the test is somewhere else (see the rule at the top). */
function entryNavigation(block: ReusableBlock, first: ActionItem | undefined, cursor: Cursor, suffix: string, sessionId: string): { step: TestCaseStep; action: ActionItem } | null {
  const route = block.recording.session.entryRoute;
  if (cursor.route === route) return null;
  if (first?.kind === 'navigation' && navigationRoute(first)) return null;
  const id = `entry${suffix}`;
  // Earlier than the action before it, so the spec builder opens the page instead of waiting for the
  // previous click to cause the navigation.
  const timestamp = (cursor.lastTs ?? first?.timestamp ?? block.recording.session.startedAt) - 0.5;
  const action: ActionItem = {
    id,
    sessionId,
    step: 0,
    kind: 'navigation',
    elementType: 'navigation',
    label: `Open ${route} (start of block "${block.name}")`,
    selector: 'window.location',
    timestamp,
    durationMs: 0,
    result: `Route changed → ${route}`,
    ...(first?.pageName ? { pageName: first.pageName } : {}),
    ...(typeof cursor.tab === 'number' ? { sourceTabId: cursor.tab } : {}),
  };
  const step: TestCaseStep = {
    id,
    actionId: id,
    step: 0,
    action: `Open ${route} to start "${block.name}"`,
    expected: `URL matches ${route}`,
    assertion: 'url_matches',
    assertValue: route,
    target: '',
    observed: `Block "${block.name}" was recorded starting on ${route}`,
    validation: 'inferred',
    included: true,
    edited: true,
  };
  return { step, action };
}

/** One check that always fails, at the place of a block that is not here. */
function missingBlock(blockStep: TestCaseStep & { blockId: string }, cursor: Cursor, sessionId: string): Inlined {
  const id = `missing-block${INLINED_SEPARATOR}${blockStep.id}`;
  const selector = missingBlockSelector(blockStep.blockId);
  const what = blockStep.action.trim() || 'A block step';
  const message = `Missing block: ${what} cannot run. The block was deleted or has not reached this computer; restore it or remove this step.`;
  const timestamp = cursor.lastTs ?? 0;
  const action: ActionItem = { id, sessionId, step: 0, kind: 'checkpoint', label: message, selector, timestamp, durationMs: 0, result: 'Failed' };
  const checkpoint: CheckpointItem = { id, sessionId, kind: 'visible', selector, expectedValue: '', actualValue: '', status: 'pass', createdAt: timestamp };
  const step: TestCaseStep = {
    id,
    actionId: id,
    step: 0,
    action: message,
    expected: 'This step fails until the block is restored or the step is removed.',
    assertion: 'visible',
    assertValue: '',
    target: selector,
    observed: 'Block not found',
    validation: 'failed',
    included: true,
    edited: true,
  };
  return { steps: [blockStep.branch ? { ...step, branch: blockStep.branch } : step], actions: [action], checkpoints: [checkpoint], variables: [] };
}
