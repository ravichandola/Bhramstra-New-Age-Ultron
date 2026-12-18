import type { ReplayResult } from '../services/replayService';
import { hashText } from '../ai/text';
import type { CheckpointItem } from '../types/session';

export type FailureSource =
  | { kind: 'checkpoint'; checkpoint: CheckpointItem }
  | { kind: 'replay'; stepTitle: string; stepNumber?: number; error: string };

export interface BugFailure {
  /** Stable per failure, so a drafted report survives re-renders. */
  id: string;
  label: string;
  source: FailureSource;
}

/** Plain-English target of a checkpoint, shared by the failure list and the report. */
export function describeExpectation(cp: Pick<CheckpointItem, 'kind' | 'selector' | 'expectedValue'>): string {
  const target = `element \`${cp.selector}\``;
  switch (cp.kind) {
    case 'visible': return `${target} is visible`;
    case 'hidden': return `${target} is hidden`;
    case 'enabled': return `${target} is enabled`;
    case 'text_equals': return `${target} shows "${cp.expectedValue}"`;
    case 'text_contains': return `${target} contains "${cp.expectedValue}"`;
    case 'url_matches': return `the URL matches "${cp.expectedValue}"`;
    case 'count': return `${target} matches ${cp.expectedValue} items`;
    case 'pdf': return `the PDF check${cp.expectedValue ? ` "${cp.expectedValue}"` : ''} passes`;
    case 'table': return `the table ${cp.expectedValue ? `check "${cp.expectedValue}"` : `at \`${cp.selector}\``} passes`;
  }
}

/** Replay step titles look like `[Page] Step 3: Click …` (optionally prefixed with ⚠). */
function parseStepTitle(title: string): { number?: number; label: string } {
  const match = title.match(/Step (\d+):\s*(.*)$/);
  return match ? { number: Number(match[1]), label: match[2] ?? '' } : { label: title };
}

export function collectFailures(checkpoints: readonly CheckpointItem[], replay: { passed: boolean; steps: ReplayResult['steps']; error?: string } | null): BugFailure[] {
  const failures: BugFailure[] = checkpoints
    .filter((cp) => cp.status === 'fail')
    .map((checkpoint) => ({
      id: `cp:${checkpoint.id}`,
      label: `Checkpoint failed: ${describeExpectation(checkpoint)}`,
      source: { kind: 'checkpoint', checkpoint },
    }));
  if (replay && !replay.passed) {
    const failed = replay.steps.find((step) => step.status === 'failed');
    const parsed = parseStepTitle(failed?.title ?? '');
    const error = replay.error ?? '';
    failures.push({
      id: `replay:${hashText(`${failed?.title ?? ''}|${error}`)}`,
      label: parsed.label ? `Replay failed at: ${parsed.label}` : 'Replay failed',
      source: { kind: 'replay', stepTitle: parsed.label, stepNumber: parsed.number, error },
    });
  }
  return failures;
}
