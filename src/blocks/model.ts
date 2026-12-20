import { releaseRowsFrom, rowsDependingOn } from '../testcase/dataSets';
import { navigationRoute } from '../services/exportService';
import { hasRecording } from '../testcase/recording';
import type { TestCase, TestCaseRecording, TestCaseStep } from '../testcase/types';
import type { ActionItem, CheckpointItem } from '../types/session';
import type { ReusableBlock } from './types';

/** Pure block operations: no storage, no UI. Inputs are never changed; new objects are returned. */

export const MAX_BLOCK_NAME = 120;

/** `rows` names the data rows that stopped a save, so the caller can offer to let them go (`releaseRows`). */
export type BlockResult = { block: ReusableBlock; testCase: TestCase } | { error: string; rows?: string[] };

export interface CreateBlockOptions {
  /** Let go of the data row values and outcomes that depend on the steps, instead of refusing. */
  releaseRows?: boolean;
}

/** A name people can tell apart in a list, or '' when nothing usable was typed. */
export function cleanBlockName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_BLOCK_NAME);
}

export const isBlockStep = (step: Pick<TestCaseStep, 'blockId'>): step is TestCaseStep & { blockId: string } => !!step.blockId;

const renumber = (steps: readonly TestCaseStep[]): TestCaseStep[] => steps.map((s, i) => ({ ...s, step: i + 1 }));

/** An id for a new block step that no other step of the test case has. */
function freshStepId(tc: Pick<TestCase, 'steps'>, blockId: string): string {
  const taken = new Set(tc.steps.map((s) => s.id));
  for (let n = 1; ; n += 1) {
    const id = `tcs-block-${blockId}-${n}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * The steps of a block as one use of it runs them. A library step is a block of one step, and what people change
 * on it in their test (words, check, optional) is meant to run. A flow of several steps runs as the flow says.
 */
export function stepsAsUsed(steps: readonly TestCaseStep[], use: TestCaseStep): TestCaseStep[] {
  const [only] = steps;
  if (!only || steps.length > 1 || !use.blockId?.startsWith('lib-')) return [...steps];
  const check = { assertion: use.assertion, assertValue: use.assertValue, target: use.target, frameSelector: use.frameSelector, table: use.table, pdf: use.pdf };
  // Library steps added before `ownCheck` carry no check of their own: only what was set on them counts.
  const own = use.ownCheck
    ? { action: use.action, expected: use.expected, optional: use.optional, timeoutSec: use.timeoutSec, waitFixed: use.waitFixed, ...check }
    : { action: use.action, expected: use.expected, ...(use.assertion ? check : {}), ...(use.optional ? { optional: true } : {}) };
  return [{ ...only, ...own }];
}

/** The one step that stands for a block in a test case. It is already reviewed: the block's own steps are. */
export function blockStepFor(block: Pick<ReusableBlock, 'id' | 'name' | 'steps'>, id: string): TestCaseStep {
  const count = block.steps.filter((s) => s.included).length;
  return {
    id,
    blockId: block.id,
    step: 0,
    action: `Run block "${block.name}"`,
    expected: `The ${count} ${count === 1 ? 'step' : 'steps'} of "${block.name}" pass as reviewed in the block.`,
    assertion: null,
    assertValue: '',
    target: '',
    observed: 'Reusable block',
    validation: 'inferred',
    included: true,
    edited: true,
  };
}

/** A checkpoint action and the checkpoint it shows, matched the way the spec builder matches them. */
const checkpointOf = (action: ActionItem) => (c: CheckpointItem) => c.createdAt === action.timestamp && c.selector === action.selector;

/** Recording order: the step number the recorder gave, then time. */
const inRecordedOrder = (actions: readonly ActionItem[]) => [...actions].sort((a, b) => a.step - b.step || a.timestamp - b.timestamp);

/** The page the recording is on just before `firstId` runs: the entry route, then each navigation's route. */
export function routeBefore(recording: TestCaseRecording, firstId: string): string {
  let route = recording.session.entryRoute;
  for (const action of inRecordedOrder(recording.actions)) {
    if (action.id === firstId) break;
    route = routeAfter(action, route) ?? route;
  }
  return route;
}

/** The route an action leaves the page on, when it changes it; undefined when the action does not navigate. */
export function routeAfter(action: ActionItem, current: string | undefined): string | undefined {
  if (action.kind === 'navigation') return navigationRoute(action) ?? (action.externalOrigin ? undefined : current);
  const changed = action.outcome?.urlChangedTo;
  return changed?.startsWith('/') && !action.frameSelector ? changed : current;
}

/** The selected steps as positions in the test case, or why they cannot become a block. */
function selectedRange(tc: TestCase, stepIds: readonly string[]): { start: number; end: number } | { error: string } {
  const wanted = new Set(stepIds);
  const positions = tc.steps.map((s, i) => (wanted.has(s.id) ? i : -1)).filter((i) => i >= 0);
  if (positions.length === 0) return { error: 'Select the steps to save as a block.' };
  if (positions.length !== wanted.size) return { error: 'Some selected steps are no longer in this test case.' };
  const start = positions[0]!;
  const end = positions[positions.length - 1]!;
  if (end - start + 1 !== positions.length) return { error: 'Select steps that follow each other, with no gap.' };
  const picked = tc.steps.slice(start, end + 1);
  if (picked.some(isBlockStep)) return { error: 'A block cannot contain another block. Leave the block step out of the selection.' };
  if (picked.some((s) => !s.included)) return { error: 'Removed steps cannot go into a block. Keep them or leave them out of the selection.' };
  return { start, end };
}

/** The actions and checkpoints the steps replay, copied from the recording. */
function partOfRecording(recording: TestCaseRecording, steps: readonly TestCaseStep[]): { actions: ActionItem[]; checkpoints: CheckpointItem[] } {
  const ids = new Set(steps.map((s) => s.actionId).filter((id): id is string => !!id));
  const actions = inRecordedOrder(recording.actions.filter((a) => ids.has(a.id)));
  const checkpoints = recording.checkpoints.filter((c) => actions.some((a) => a.kind === 'checkpoint' && checkpointOf(a)(c)));
  return { actions, checkpoints };
}

/** The recording without the actions no remaining step points at (and their checkpoints). */
function withoutUnused(recording: TestCaseRecording, moved: readonly ActionItem[], remaining: readonly TestCaseStep[]): TestCaseRecording {
  const stillUsed = new Set(remaining.map((s) => s.actionId).filter(Boolean));
  const gone = moved.filter((a) => !stillUsed.has(a.id));
  if (gone.length === 0) return recording;
  const goneIds = new Set(gone.map((a) => a.id));
  const actions = recording.actions.filter((a) => !goneIds.has(a.id));
  const keptChecks = actions.filter((a) => a.kind === 'checkpoint');
  const checkpoints = recording.checkpoints.filter(
    (c) => !gone.some((a) => a.kind === 'checkpoint' && checkpointOf(a)(c)) || keptChecks.some((a) => checkpointOf(a)(c))
  );
  return { ...recording, actions, checkpoints };
}

/**
 * Turns a run of steps of a test case into a block and puts one block step in their place. The block keeps the
 * steps as reviewed plus the actions and checkpoints they replay, and starts on the page the first step ran on.
 * Actions nothing else in the test case uses leave its recording.
 */
export function createBlockFromSteps(tc: TestCase, stepIds: readonly string[], name: string, now: number, id: string, options: CreateBlockOptions = {}): BlockResult {
  const cleaned = cleanBlockName(name);
  if (!cleaned) return { error: 'Give the block a name, such as "Sign in".' };
  if (!hasRecording(tc)) return { error: 'This test case has no recording to take the steps from.' };
  const range = selectedRange(tc, stepIds);
  if ('error' in range) return range;

  const picked = tc.steps.slice(range.start, range.end + 1);
  const rows = rowsDependingOn(tc, picked.map((s) => s.id));
  if (rows.length && !options.releaseRows) {
    return { error: `The data rows ${rows.join(', ')} set values or end in these steps. A block's steps cannot vary by row: change or delete those rows first.`, rows };
  }
  const dataSets = rows.length ? releaseRowsFrom(tc, picked.map((s) => s.id)) : tc.dataSets;
  const { actions, checkpoints } = partOfRecording(tc.recording, picked);
  const first = actions[0];
  const entryRoute = first ? routeBefore(tc.recording, first.id) : tc.recording.session.entryRoute;
  const block: ReusableBlock = {
    id,
    name: cleaned,
    steps: renumber(picked),
    recording: structuredClone({
      session: { ...tc.recording.session, entryRoute, currentPageName: first?.pageName ?? tc.recording.session.currentPageName, gaps: [] },
      actions,
      checkpoints,
    }),
    updatedAt: now,
  };

  const blockStep = blockStepFor(block, freshStepId(tc, id));
  const steps = renumber([...tc.steps.slice(0, range.start), blockStep, ...tc.steps.slice(range.end + 1)]);
  return { block, testCase: { ...tc, steps, recording: withoutUnused(tc.recording, actions, steps), ...(dataSets ? { dataSets } : {}) } };
}

/** Adds a block step at `atIndex` (0 = first; past the end = last). */
export function insertBlockStep(tc: TestCase, block: Pick<ReusableBlock, 'id' | 'name' | 'steps'>, atIndex: number): TestCase {
  const at = Math.max(0, Math.min(Math.trunc(atIndex) || 0, tc.steps.length));
  const step = blockStepFor(block, freshStepId(tc, block.id));
  return { ...tc, steps: renumber([...tc.steps.slice(0, at), step, ...tc.steps.slice(at)]) };
}

/** Which test cases use each block (a test case is listed once however often it uses the block). */
export function blockUsage(blocks: readonly Pick<ReusableBlock, 'id'>[], testCases: readonly TestCase[]): Map<string, TestCase[]> {
  const usage = new Map<string, TestCase[]>(blocks.map((b) => [b.id, []]));
  for (const tc of testCases) {
    const used = new Set(tc.steps.filter(isBlockStep).map((s) => s.blockId));
    for (const blockId of used) usage.get(blockId)?.push(tc);
  }
  return usage;
}

/** Block steps whose block is not here (deleted, or not synced to this computer yet). */
export function missingBlockSteps(tc: Pick<TestCase, 'steps'>, blocks: readonly Pick<ReusableBlock, 'id'>[]): TestCaseStep[] {
  const known = new Set(blocks.map((b) => b.id));
  return tc.steps.filter((s) => isBlockStep(s) && !known.has(s.blockId));
}

export function renameBlock(block: ReusableBlock, name: string, now: number): ReusableBlock | { error: string } {
  const cleaned = cleanBlockName(name);
  if (!cleaned) return { error: 'Give the block a name, such as "Sign in".' };
  return { ...block, name: cleaned, updatedAt: now };
}

/** The block with edited steps. A step keeps pointing at its recorded action; at least one step must stay. */
export function setBlockSteps(block: ReusableBlock, steps: readonly TestCaseStep[], now: number): ReusableBlock | { error: string } {
  if (!steps.some((s) => s.included)) return { error: 'Keep at least one step in the block.' };
  if (steps.some(isBlockStep)) return { error: 'A block cannot contain another block.' };
  return { ...block, steps: renumber(steps), updatedAt: now };
}

/** The block step's text follows the block's current name and size, so a renamed block reads right everywhere. */
export function blockStepLabel(block: Pick<ReusableBlock, 'name' | 'steps'>): string {
  const count = block.steps.filter((s) => s.included).length;
  return `${block.name} · ${count} ${count === 1 ? 'step' : 'steps'}`;
}
