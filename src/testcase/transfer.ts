import { mergeVariables } from '../blocks/expand';
import type { ActionItem, CheckpointItem } from '../types/session';
import { rowsDependingOn } from './dataSets';
import { COPIED, recordedPages } from './pages';
import { normalizeBranches } from './branches';
import { deleteStep, renumber } from './steps';
import type { TestCase, TestCaseRecording, TestCaseStep } from './types';

/**
 * Copying or moving one step to another test case. A step replays a recorded action, so the action (with its check
 * and test variable) goes with it into the target's recording. Pure: inputs are never changed.
 */

export type TransferMode = 'copy' | 'move';
export type TransferResult = { source: TestCase; target: TestCase } | { error: string };

/**
 * `base` plus what was copied into `own`. A draft's recording is taken again from its saved session when it is
 * submitted, authorized or exported, and that session does not have the copied steps.
 */
export function withCopied(base: TestCaseRecording, own: TestCaseRecording | undefined): TestCaseRecording {
  if (!own || own === base) return base;
  const known = new Set([...base.actions, ...base.checkpoints].map((x) => x.id));
  const extra = (x: { id: string }) => x.id.includes(COPIED) && !known.has(x.id);
  const actions = own.actions.filter(extra);
  if (actions.length === 0) return base;
  const variables = [...(base.session.testData ?? [])];
  for (const v of own.session.testData ?? []) if (!variables.some((x) => x.name === v.name)) variables.push(v);
  return {
    session: { ...base.session, ...(variables.length ? { testData: variables } : {}) },
    actions: [...base.actions, ...actions],
    checkpoints: [...base.checkpoints, ...own.checkpoints.filter(extra)],
  };
}

/**
 * Tab ids differ between recordings, and the spec waits for a new tab when it sees an unknown one. The source's
 * first tab is the target's first tab; a popup stays a tab of its own.
 */
function tabIn(from: TestCaseRecording, into: TestCaseRecording, tab: number | undefined): number | undefined {
  const first = (r: TestCaseRecording) => r.actions.find((a) => typeof a.sourceTabId === 'number')?.sourceTabId;
  return tab === undefined || tab === first(from) ? first(into) : tab;
}

/** The target's recording with the source step's action added, and the step pointing at the new copy. */
function carry(from: TestCaseRecording, into: TestCaseRecording, step: TestCaseStep, key: string): { recording: TestCaseRecording; actionId: string } | { error: string } {
  const action = from.actions.find((a) => a.id === step.actionId);
  if (!action) return { error: 'The recorded action of this step is no longer stored, so it cannot go to another test case.' };
  if (from.session.origin !== into.session.origin) return { error: 'These two test cases were recorded on different apps.' };

  const merged = mergeVariables(into.session.testData ?? [], (from.session.testData ?? []).filter((v) => v.name === action.dataRef));
  // A check is paired with its action by time and selector, so a copy must not share both with an existing one.
  let timestamp = action.timestamp;
  while (into.actions.some((a) => a.timestamp === timestamp && a.selector === action.selector)) timestamp += 0.001;
  const actionId = `${action.id}${COPIED}${key}`;
  const dataRef = action.dataRef ? merged.renamed.get(action.dataRef) ?? action.dataRef : undefined;
  const recordedPage = action.recordedPage ?? recordedPages(from).get(action.id);
  const tab = tabIn(from, into, action.sourceTabId);
  const { sourceTabId: _tab, ...rest } = action;
  const copied: ActionItem = { ...rest, id: actionId, sessionId: into.session.id, timestamp, ...(tab !== undefined ? { sourceTabId: tab } : {}), ...(dataRef ? { dataRef } : {}), ...(recordedPage ? { recordedPage } : {}) };
  const checks: CheckpointItem[] =
    action.kind === 'checkpoint'
      ? from.checkpoints
          .filter((c) => c.createdAt === action.timestamp && c.selector === action.selector)
          .map(({ sourceTabId: _from, ...c }) => ({ ...c, id: `${c.id}${COPIED}${key}`, sessionId: into.session.id, createdAt: timestamp, ...(tab !== undefined ? { sourceTabId: tab } : {}) }))
      : [];
  return {
    actionId,
    recording: structuredClone({
      session: { ...into.session, ...(merged.variables.length ? { testData: merged.variables } : {}) },
      actions: [...into.actions, copied],
      checkpoints: [...into.checkpoints, ...checks],
    }),
  };
}

/** Puts the step into `target` at `atIndex` (0 = first; past the end = last); a move also takes it out of `source`. */
export function transferStep(source: TestCase, target: TestCase, stepId: string, atIndex: number, mode: TransferMode, key: string): TransferResult {
  const step = source.steps.find((s) => s.id === stepId);
  if (!step) return { error: 'This step is no longer in the test case.' };
  if (source.id === target.id) return { error: 'Choose another test case.' };
  if (mode === 'move') {
    const rows = rowsDependingOn(source, [stepId]);
    if (rows.length) return { error: `The data rows ${rows.join(', ')} use this step. Change or delete those rows first, or copy the step instead.` };
  }

  let recording = target.recording;
  let actionId = step.actionId;
  if (step.actionId) {
    if (!source.recording || !target.recording) return { error: 'The recording of one of these test cases is no longer stored.' };
    const carried = carry(source.recording, target.recording, step, key);
    if ('error' in carried) return carried;
    ({ recording, actionId } = carried);
  }

  const at = Math.max(0, Math.min(Math.trunc(atIndex) || 0, target.steps.length));
  // The copy joins the side of the step it lands before; its old If stays behind.
  const { branch: _from, ...plain } = step;
  const side = target.steps[at]?.branch;
  const added: TestCaseStep = { ...plain, id: `tcs${COPIED}${key}`, ...(side ? { branch: side } : {}), ...(actionId ? { actionId } : {}), edited: true };
  return {
    source: mode === 'move' ? { ...source, steps: deleteStep(source.steps, stepId), restructured: true } : source,
    target: {
      ...target,
      steps: renumber(normalizeBranches([...target.steps.slice(0, at), added, ...target.steps.slice(at)])),
      ...(recording ? { recording } : {}),
      restructured: true,
    },
  };
}
