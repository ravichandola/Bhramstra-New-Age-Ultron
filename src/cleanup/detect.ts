import { historyNavigationOfLabel } from '../shared/historyNavigation';
import { navigationRoute } from '../services/exportService';
import type { ActionItem } from '../types/session';

/** Rule-based cleanup suggestions. They only ever propose; nothing is removed until the user accepts. */

export type CleanupRule = 'duplicate_click' | 'repeated_navigation' | 'overwritten_input' | 'hover_noise';

export type CleanupAction = Pick<ActionItem, 'id' | 'step' | 'kind' | 'label' | 'result' | 'selector' | 'frameSelector' | 'elementType' | 'timestamp' | 'externalOrigin' | 'inputValue'>;

export interface CleanupSuggestion {
  /** `<rule>:<actionId>`, stable while the recording grows. */
  id: string;
  rule: CleanupRule;
  /** The step proposed for removal. */
  actionId: string;
  step: number;
  /** Recorded label of that step (typed values redacted by the explainer, not here). */
  label: string;
  /** The step that makes it redundant. */
  keptStep?: number;
  reason: string;
}

export type CleanupDecision = 'accepted' | 'rejected';
export type CleanupDecisions = Record<string, CleanupDecision>;

const DUPLICATE_CLICK_WINDOW_MS = 1500;
const HOVER_SWEEP_WINDOW_MS = 1000;
const NOT_REPEATABLE_CLICK = /^(Double-click|Right-click|Press)\b/;

const sameTarget = (a: CleanupAction, b: CleanupAction) => a.selector === b.selector && a.frameSelector === b.frameSelector;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

function suggestion(rule: CleanupRule, action: CleanupAction, reason: string, keptStep?: number): CleanupSuggestion {
  return { id: `${rule}:${action.id}`, rule, actionId: action.id, step: action.step, label: action.label, keptStep, reason };
}

export function detectCleanup(actions: readonly CleanupAction[], options: { entryRoute?: string } = {}): CleanupSuggestion[] {
  const ordered = [...actions].sort((a, b) => a.step - b.step);
  const found = new Map<string, CleanupSuggestion>();
  const add = (s: CleanupSuggestion) => { if (!found.has(s.actionId)) found.set(s.actionId, s); };

  ordered.forEach((cur, i) => {
    const prev = ordered[i - 1];

    if (cur.kind === 'navigation' && !cur.externalOrigin && !historyNavigationOfLabel(cur.label)) {
      const route = navigationRoute(cur);
      if (route && prev?.kind === 'navigation' && navigationRoute(prev) === route) {
        add(suggestion('repeated_navigation', cur, `Navigates to ${route} again right after step ${prev.step}.`, prev.step));
      } else if (route && !prev && route === options.entryRoute) {
        add(suggestion('repeated_navigation', cur, `The test already opens ${route} at the start.`));
      }
    }
    if (!prev) return;

    if (
      cur.kind === 'click' && prev.kind === 'click' && sameTarget(cur, prev) && cur.label === prev.label &&
      cur.elementType !== 'checkbox' && !NOT_REPEATABLE_CLICK.test(cur.label) && !/\(opens in new tab\)$/.test(cur.result) &&
      !cur.externalOrigin && cur.timestamp - prev.timestamp < DUPLICATE_CLICK_WINDOW_MS
    ) {
      add(suggestion('duplicate_click', cur, `Same element clicked again ${seconds(cur.timestamp - prev.timestamp)} after step ${prev.step}.`, prev.step));
    }

    if (
      cur.kind === 'input' && prev.kind === 'input' && sameTarget(cur, prev) &&
      cur.elementType !== 'file' && cur.elementType !== 'checkbox'
    ) {
      add(suggestion('overwritten_input', prev, `The same field is filled again in step ${cur.step}, which replaces this value.`, cur.step));
    }

    if (cur.kind === 'hover' && prev.kind === 'hover' && cur.timestamp - prev.timestamp < HOVER_SWEEP_WINDOW_MS) {
      if (sameTarget(cur, prev)) add(suggestion('hover_noise', cur, `Same element hovered again after step ${prev.step}.`, prev.step));
      else add(suggestion('hover_noise', prev, `The pointer only passed over this on its way to step ${cur.step}.`, cur.step));
    }
  });

  return [...found.values()].sort((a, b) => a.step - b.step);
}

/** Drops accepted removals and renumbers, so exports and replay stay gap-free. Pending and rejected steps stay. */
export function applyCleanup<T extends Pick<ActionItem, 'id' | 'step'>>(
  actions: readonly T[],
  suggestions: readonly CleanupSuggestion[],
  decisions: CleanupDecisions
): T[] {
  const removed = new Set(suggestions.filter((s) => decisions[s.id] === 'accepted').map((s) => s.actionId));
  if (removed.size === 0) return actions as T[];
  return [...actions]
    .sort((a, b) => a.step - b.step)
    .filter((a) => !removed.has(a.id))
    .map((a, i) => ({ ...a, step: i + 1 }));
}
