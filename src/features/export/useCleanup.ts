import { useMemo } from 'react';
import { applyCleanup, detectCleanup, type CleanupSuggestion } from '../../cleanup/detect';
import { useCleanupStore } from '../../store/useCleanupStore';
import type { ActionItem } from '../../types/session';

export interface CleanupView {
  suggestions: CleanupSuggestion[];
  /** Recorded actions minus the steps the user accepted for removal, renumbered. Feed everything downstream with this. */
  actions: ActionItem[];
}

export function useCleanup(recordedActions: readonly ActionItem[], entryRoute?: string): CleanupView {
  const decisions = useCleanupStore((s) => s.decisions);
  const suggestions = useMemo(() => detectCleanup(recordedActions, { entryRoute }), [recordedActions, entryRoute]);
  const actions = useMemo(() => applyCleanup(recordedActions, suggestions, decisions), [recordedActions, suggestions, decisions]);
  return { suggestions, actions };
}
