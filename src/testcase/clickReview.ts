import type { ActionItem, ActionOutcome, ClickSignal } from '../types/session';

export type ClickConfidence = 'likely' | 'unsure';

const hasOutcome = (o?: ActionOutcome): boolean =>
  !!o && !!(o.urlChangedTo || o.titleChangedTo || o.appeared.length || o.disappeared.length || o.countChanged?.length);

/**
 * How sure the recorder is that a click was meant. An unsure click is likely once the page showed an effect:
 * outcomes arrive for every step, so no extra message is needed. A step with no `inferred` field is fully confident.
 */
export function effectiveConfidence(action: Pick<ActionItem, 'inferred' | 'outcome'>): ClickConfidence {
  const inferred = action.inferred;
  if (!inferred || inferred.confidence === 'likely') return 'likely';
  return hasOutcome(action.outcome) ? 'likely' : 'unsure';
}

/** The steps still needing a person to say they were meant. */
export const unsureActions = <T extends Pick<ActionItem, 'inferred' | 'outcome'>>(actions: readonly T[]): T[] =>
  actions.filter((a) => effectiveConfidence(a) === 'unsure');

const SIGNAL_WORDS: Record<ClickSignal, string> = {
  pointer: 'it shows a pointer cursor',
  hint: 'it looks clickable',
  row: 'it is a row',
  focusable: 'it can take focus',
  icon: 'it is an icon',
  handled: 'the page handled the click',
};

/** Why the recorder took the click for a step, in words for the chip's tooltip. */
export function describeSignals(signals: readonly ClickSignal[]): string {
  return signals.length ? `Recorded because ${signals.map((s) => SIGNAL_WORDS[s]).join(', ')}.` : 'Recorded from the text clicked; nothing else marked it as a control.';
}
