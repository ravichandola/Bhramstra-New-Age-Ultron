import { confirmAction, type ConfirmOptions } from '../../shared/confirm';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The question asked before a finished recording is replaced by a new one. */
export function replaceSessionPrompt(actionCount: number, checkpointCount: number): ConfirmOptions {
  return {
    tone: 'warning',
    title: 'Replace the saved session?',
    description: `${plural(actionCount, 'step', 'steps')} and ${plural(checkpointCount, 'checkpoint', 'checkpoints')} from this recording will be replaced.${actionCount > 0 ? ' Your draft test case stays; the raw recording does not.' : ''}`,
    confirmLabel: 'Replace and record',
    cancelLabel: 'Keep it',
  };
}

/** True when it is fine to start: nothing is saved, or the person agreed to replace it. */
export async function confirmReplaceSession(hasFinished: boolean, actionCount: number, checkpointCount: number): Promise<boolean> {
  if (!hasFinished) return true;
  return confirmAction(replaceSessionPrompt(actionCount, checkpointCount));
}
