import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyCleanup, detectCleanup } from '../../../cleanup/detect';
import { setAiProvider, useAiStore } from '../../../store/useAiStore';
import { useCleanupStore } from '../../../store/useCleanupStore';
import { CleanupSection } from '../CleanupSection';

const mk = (step: number, over = {}): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: 'Click on "Pay" button', elementType: 'button', result: 'Clicked',
  selector: '#pay', timestamp: step * 100, durationMs: 0, ...over,
});
const actions = [mk(1), mk(2), mk(3, { selector: '#n' }), mk(4, { selector: '#n' })];
const suggestions = detectCleanup(actions);

beforeEach(() => {
  useCleanupStore.setState({ decisions: {} });
  useAiStore.setState({ availability: 'checking', status: 'idle', task: null, progress: 0, error: null, cleanupReasons: {} });
  setAiProvider({ availability: async () => 'unsupported', prepare: async () => {}, generateJson: async () => ({}) });
});

describe('CleanupSection', () => {
  it('says so when nothing is redundant', () => {
    render(<CleanupSection suggestions={[]} recordedActions={actions} />);
    expect(screen.getByTestId('cleanup-empty')).toBeInTheDocument();
  });

  it('removes only what the user accepts, and supports keep and undo', async () => {
    render(<CleanupSection suggestions={suggestions} recordedActions={actions} />);
    expect(screen.getByRole('status')).toHaveTextContent('2 steps may be redundant');
    expect(useCleanupStore.getState().decisions).toEqual({});

    await userEvent.click(screen.getByTestId('cleanup-accept-duplicate_click:a2'));
    await userEvent.click(screen.getByTestId('cleanup-reject-duplicate_click:a4'));
    const { decisions } = useCleanupStore.getState();
    expect(decisions).toEqual({ 'duplicate_click:a2': 'accepted', 'duplicate_click:a4': 'rejected' });
    expect(applyCleanup(actions, suggestions, decisions).map((a: any) => a.id)).toEqual(['a1', 'a3', 'a4']);
    expect(screen.getByRole('status')).toHaveTextContent('1 removed from exports and replay');

    await userEvent.click(screen.getByLabelText('Undo for step 2'));
    expect(useCleanupStore.getState().decisions).toEqual({ 'duplicate_click:a4': 'rejected' });
  });

  it('offers remove-all for several pending suggestions', async () => {
    render(<CleanupSection suggestions={suggestions} recordedActions={actions} />);
    await userEvent.click(screen.getByTestId('cleanup-accept-all'));
    expect(Object.values(useCleanupStore.getState().decisions)).toEqual(['accepted', 'accepted']);
    expect(screen.queryByTestId('cleanup-accept-all')).not.toBeInTheDocument();
  });

  it('shows AI-worded reasons when the model is available', async () => {
    setAiProvider({ availability: async () => 'available', prepare: async () => {}, generateJson: async () => ({ reasons: [{ n: 1, reason: 'Looks like an accidental double click' }] }) });
    render(<CleanupSection suggestions={suggestions} recordedActions={actions} />);
    await userEvent.click(await screen.findByTestId('ai-cleanup-btn'));
    await waitFor(() => expect(screen.getByTestId('cleanup-duplicate_click:a2')).toHaveTextContent('Looks like an accidental double click.'));
  });
});
