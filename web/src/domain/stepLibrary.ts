import {
  blockStepFor, createBlockFromSteps, type ReusableBlock, type TestCaseRecording, type TestDataRow,
} from '../shared-kernel/testCases';
import type { SharedTestCaseStep } from './testCase';

/** The approved version of one test case, as far as its steps can be used elsewhere. */
export interface LibraryCase {
  id: string;
  title: string;
  steps: SharedTestCaseStep[];
  recording: TestCaseRecording | null;
  dataSets: TestDataRow[];
}

/** One step people can add to another test: the same action on the same page is listed once. */
export interface LibraryStep {
  key: string;
  page: string;
  step: SharedTestCaseStep;
  /** How many approved test cases have it. */
  usedIn: number;
  /** The case its recording is taken from; absent when no case has one, so only the words can be copied. */
  source?: LibraryCase;
}

export const NO_PAGE = 'No page';

const recordedAction = (from: LibraryCase, step: SharedTestCaseStep) =>
  step.actionId ? from.recording?.actions.find((a) => a.id === step.actionId) : undefined;

/** FNV-1a: short and the same every time, so one library step is one block however often it is added. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Every step of the approved cases that can stand on its own, by page, the most used first. */
export function buildStepLibrary(cases: readonly LibraryCase[]): LibraryStep[] {
  const found = new Map<string, LibraryStep & { cases: Set<string> }>();
  for (const from of cases) {
    for (const step of from.steps) {
      // An If means nothing without its sides, and a block is added as a block.
      if (step.decision || step.blockId || step.included === false || !step.action.trim()) continue;
      const action = recordedAction(from, step);
      const page = action?.pageName || NO_PAGE;
      const key = JSON.stringify([page, step.action.trim().toLowerCase(), step.assertion ?? '', step.assertValue, step.target || action?.selector || '', ...(step.table ? [step.table] : []), ...(step.pdf ? [step.pdf] : [])]);
      const entry = found.get(key) ?? { key, page, step, usedIn: 0, cases: new Set<string>() };
      entry.cases.add(from.id);
      entry.usedIn = entry.cases.size;
      if (!entry.source && action) Object.assign(entry, { source: from, step });
      found.set(key, entry);
    }
  }
  return [...found.values()]
    .map(({ cases: _ids, ...entry }) => entry)
    // The sort is stable: steps used equally often stay in the order they were recorded.
    .sort((a, b) => a.page.localeCompare(b.page) || b.usedIn - a.usedIn);
}

/** The one-step block that carries a library step's recording, or null when only its words can be copied. */
export function libraryBlock(entry: LibraryStep, now: number): ReusableBlock | null {
  const { source, step } = entry;
  if (!source?.recording) return null;
  const { branch: _side, position: _place, ...own } = step;
  const made = createBlockFromSteps(
    {
      id: source.id, sessionId: source.recording.session.id, title: source.title, objective: '', preconditions: '',
      steps: [own], dataSets: source.dataSets, recording: source.recording, status: 'draft', generatedAt: now,
    },
    [step.id],
    `${entry.page} · ${step.action}`,
    now,
    `lib-${hash(entry.key)}`,
    // The returned test case is thrown away, so letting the rows go changes nothing stored; it only stops the refusal.
    { releaseRows: true },
  );
  return 'error' in made ? null : made.block;
}

/** The step a test gets: it runs the block, or (without one) is a written instruction. */
export function stepFromLibrary(entry: LibraryStep, block: ReusableBlock | null, id: string): SharedTestCaseStep {
  const { action, expected } = entry.step;
  if (block) {
    // The check travels on the step itself, so that it is seen, can be changed, and the change runs.
    const { assertion, assertValue, target, frameSelector, table, optional, timeoutSec, waitFixed } = entry.step;
    return { ...blockStepFor(block, id), action, expected, assertion, assertValue, target, frameSelector, table, optional, timeoutSec, waitFixed, ownCheck: true };
  }
  const { actionId: _action, branch: _side, position: _place, ...words } = entry.step;
  return { ...words, id, validation: 'inferred', included: true, edited: true, observed: 'Added from the step library' };
}
