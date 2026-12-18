import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFeedbackStore } from '../../../shared/confirm';
import { useSessionStore } from '../../../store/useSessionStore';
import type { ActionItem } from '../../../types/session';
import { StepsPanel } from '../ActionsTab';

const action = (n: number, extra: Partial<ActionItem> = {}) => ({ id: `a${n}`, sessionId: 's', step: n, kind: 'click', label: `Click ${n}`, timestamp: n, selector: `#b${n}`, durationMs: 0, result: 'ok', ...extra }) as ActionItem;
const unsure = { inferred: { confidence: 'unsure' as const, signals: [] } };

const show = (actions: ActionItem[], deleteActions = vi.fn(async () => {}), status = 'stopped') => {
  useSessionStore.setState({ actions, deleteActions, session: { status } as never });
  render(<StepsPanel />);
  return deleteActions;
};

describe('unsure clicks in the steps panel', () => {
  beforeEach(() => useSessionStore.setState({ actions: [], session: null }));

  it('shows a chip and offers nothing when every step is sure', () => {
    show([action(1), action(2, { inferred: { confidence: 'likely', signals: ['row'] } })]);
    expect(screen.queryByTestId('actions-review-bar')).toBeNull();
    expect(screen.getByTestId('action-confidence-2')).toHaveTextContent('Likely');
    expect(screen.queryByTestId('action-confidence-1')).toBeNull();
  });

  it('filters to the steps that need review and counts them', () => {
    show([action(1), action(2, unsure), action(3, unsure), action(4, { ...unsure, outcome: { appeared: [], disappeared: [], urlChangedTo: '/x' } })]);
    expect(screen.getByTestId('actions-needs-review')).toHaveTextContent('Needs review (2)');
    expect(screen.getByTestId('action-confidence-2')).toHaveTextContent('Unsure');
    expect(screen.getByTestId('action-confidence-4')).toHaveTextContent('Likely');
    fireEvent.click(screen.getByTestId('actions-needs-review'));
    expect(screen.getAllByTestId(/^action-row-/)).toHaveLength(2);
    fireEvent.click(screen.getByTestId('actions-needs-review'));
    expect(screen.getAllByTestId(/^action-row-/)).toHaveLength(4);
  });

  it('deletes the unsure clicks after a confirmation, and only those', async () => {
    const del = show([action(1), action(2, unsure), action(3, unsure)]);
    fireEvent.click(screen.getByTestId('actions-delete-unsure'));
    await waitFor(() => expect(useFeedbackStore.getState().request).toBeTruthy());
    expect(useFeedbackStore.getState().request!.title).toBe('Delete 2 unsure clicks?');
    act(() => useFeedbackStore.getState().request!.resolve(true));
    await waitFor(() => expect(del).toHaveBeenCalledWith(['a2', 'a3']));
  });

  it('does not delete when the confirmation is declined, or while recording', async () => {
    const del = show([action(2, unsure)]);
    fireEvent.click(screen.getByTestId('actions-delete-unsure'));
    await waitFor(() => expect(useFeedbackStore.getState().request).toBeTruthy());
    act(() => useFeedbackStore.getState().request!.resolve(false));
    expect(del).not.toHaveBeenCalled();
  });

  it('disables bulk delete while recording', () => {
    show([action(2, unsure)], vi.fn(async () => {}), 'recording');
    expect(screen.getByTestId('actions-delete-unsure')).toBeDisabled();
  });
});
